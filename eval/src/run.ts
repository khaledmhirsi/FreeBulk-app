/**
 * Score the REAL pipeline — provider call, clamp, resolver, gram engine,
 * confidence — against the weighed golden set.
 *
 *   ANTHROPIC_API_KEY=… npm run eval:run -- --provider anthropic [--model id] [--limit 10] [--dry-run]
 *
 * Keys come from the environment only (ANTHROPIC_API_KEY, OPENAI_API_KEY,
 * GOOGLE_API_KEY, OPENROUTER_API_KEY) and are never written anywhere.
 * Writes eval/reports/<timestamp>.json and prints the gate. It never edits
 * baselines.json by itself — promoting a run to "measured" is a reviewed step.
 */
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { SEEDED_BASELINES } from '@nutai/confidence'
import { VISION_WIRE_SCHEMA } from '@nutai/core-schema'
import { openNodeDb } from '@nutai/db-adapter/node'
import type { PersonalPriors } from '@nutai/gram-engine'
import { runPipeline } from '@nutai/pipeline'
import { anthropicWireSchema, cheapestModel, geminiWireSchema, openAiWireSchema, type ProviderId } from '@nutai/prompt'
import type { DbAdapter } from '@nutai/db-adapter'
import type { FoodDb } from '@nutai/gram-engine'
import { MIN_N_FOR_MEASURED, dishTruth, validateManifest, type GoldenDish } from './golden'
import {
  computeMetrics,
  errorVsPortionSlope,
  evaluateGate,
  metricsByPathway,
  metricsByStratum,
  type Baselines,
  type GroundTruth,
  type Prediction,
} from './scorers'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..')
const GOLDEN = join(ROOT, 'eval/data/golden')
const CORPUS = join(ROOT, 'apps/mobile/assets/nutrition.db')
const ENV_KEY: Record<ProviderId, string> = {
  anthropic: 'ANTHROPIC_API_KEY',
  openai: 'OPENAI_API_KEY',
  google: 'GOOGLE_API_KEY',
  openrouter: 'OPENROUTER_API_KEY',
}

/**
 * The app's own provider client and portion loader — the exact code a phone runs.
 * Loaded by path so the root tsconfig does not re-type-check app files under its
 * stricter settings; the app's tsconfig owns them.
 */
interface AppModules {
  runScanWithFallback(req: {
    provider: ProviderId
    model: string
    credential: { kind: 'api_key'; value: string }
    imagesBase64: string[]
    localSignalsBlock: string
    jsonSchema: unknown
  }): Promise<
    | { ok: true; value: { raw: unknown; costUsd: number } }
    | { ok: false; error: { kind: string; message: string } }
  >
  loadFoodDb(db: DbAdapter): Promise<FoodDb>
}

async function loadAppModules(): Promise<AppModules> {
  const mobile = join(ROOT, 'apps/mobile/src')
  const client = await import(join(mobile, 'inference/pathA/client.ts'))
  const portions = await import(join(mobile, 'db/portions.ts'))
  return { runScanWithFallback: client.runScanWithFallback, loadFoodDb: portions.loadFoodDb }
}

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`)
  return i >= 0 ? process.argv[i + 1] : undefined
}

function wireSchemaFor(provider: ProviderId): Record<string, unknown> {
  if (provider === 'anthropic') return anthropicWireSchema(VISION_WIRE_SCHEMA)
  if (provider === 'openai' || provider === 'openrouter') return openAiWireSchema(VISION_WIRE_SCHEMA)
  return geminiWireSchema(VISION_WIRE_SCHEMA)
}

/** Same preprocessing as the app (1024 px wide, JPEG q80), so the model sees what a phone would send. */
let scratch: string | null = null

function photoBase64(path: string): string {
  if (process.platform === 'darwin') {
    scratch ??= mkdtempSync(join(tmpdir(), 'freebulk-eval-'))
    const out = join(scratch, 'p.jpg')
    execFileSync('sips', ['--resampleWidth', '1024', '-s', 'format', 'jpeg', '-s', 'formatOptions', '80', path, '--out', out], {
      stdio: 'ignore',
    })
    return readFileSync(out).toString('base64')
  }
  return readFileSync(path).toString('base64')
}

/** The pathway carrying the most grams labels the dish for per-pathway metrics. */
function dominantPathway(items: Array<{ gramPathway: string; row: { grams: number } }>): string {
  const by = new Map<string, number>()
  for (const i of items) by.set(i.gramPathway, (by.get(i.gramPathway) ?? 0) + i.row.grams)
  return [...by.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? 'none'
}

async function main() {
  const manifestPath = join(GOLDEN, 'manifest.json')
  if (!existsSync(manifestPath)) {
    console.error(`No golden set at ${manifestPath}. See eval/src/golden.ts for the format.`)
    process.exit(1)
  }
  const { manifest, issues } = validateManifest(JSON.parse(readFileSync(manifestPath, 'utf8')))
  if (!manifest) {
    for (const i of issues) console.error(`  ${i.dishId}: ${i.problem}`)
    process.exit(1)
  }
  const missing = manifest.dishes.filter((d) => !existsSync(join(GOLDEN, d.photo)))
  if (missing.length) {
    for (const d of missing) console.error(`  ${d.id}: photo not found (${d.photo})`)
    process.exit(1)
  }

  const limit = Number(arg('limit') ?? Infinity)
  const dishes: GoldenDish[] = manifest.dishes.slice(0, limit)
  const truth: GroundTruth[] = dishes.map((d) => ({ dishId: d.id, stratum: d.stratum, ...dishTruth(d) }))

  const counts = Object.entries(
    dishes.reduce<Record<string, number>>((a, d) => ((a[d.stratum] = (a[d.stratum] ?? 0) + 1), a), {}),
  )
  console.log(`${dishes.length} dishes: ${counts.map(([s, n]) => `${s}=${n}`).join(', ')}`)
  if (process.argv.includes('--dry-run')) return

  const provider = (arg('provider') ?? 'anthropic') as ProviderId
  const key = process.env[ENV_KEY[provider]]
  if (!key) {
    console.error(`Set ${ENV_KEY[provider]} in the environment.`)
    process.exit(1)
  }
  const model = arg('model') ?? cheapestModel(provider).id
  if (!existsSync(CORPUS)) {
    console.error('Nutrition corpus missing — run `npm run data:build` first.')
    process.exit(1)
  }

  const { runScanWithFallback, loadFoodDb } = await loadAppModules()
  const db = openNodeDb(CORPUS, { readonly: true })
  const foodDb = await loadFoodDb(db)
  const priors: PersonalPriors = { get: () => null, containers: new Map() }

  const predictions: Prediction[] = []
  const failures: Array<{ dishId: string; reason: string }> = []
  let costUsd = 0

  for (const d of dishes) {
    process.stdout.write(`  ${d.id} … `)
    const outcome = await runScanWithFallback({
      provider,
      model,
      credential: { kind: 'api_key', value: key },
      imagesBase64: [photoBase64(join(GOLDEN, d.photo))],
      localSignalsBlock: '',
      jsonSchema: wireSchemaFor(provider),
    })
    if (!outcome.ok) {
      failures.push({ dishId: d.id, reason: `${outcome.error.kind}: ${outcome.error.message}` })
      console.log(`failed (${outcome.error.kind})`)
      continue
    }
    costUsd += outcome.value.costUsd

    const result = await runPipeline(
      outcome.value.raw,
      { db, priors, baselines: SEEDED_BASELINES, path: 'cloud', now: Date.now() },
      foodDb,
    )
    if (!result || !result.isFood) {
      failures.push({ dishId: d.id, reason: result ? `refused: ${result.refusalReason}` : 'unusable payload' })
      console.log('unusable')
      continue
    }

    const p: Prediction = {
      dishId: d.id,
      stratum: d.stratum,
      pathway: dominantPathway(result.items),
      predictedKcal: result.totals.kcal,
      predictedGrams: result.items.reduce((a, i) => a + i.row.grams, 0),
      bandHalfPct: result.mealBand.halfPct,
    }
    predictions.push(p)
    const t = truth.find((x) => x.dishId === d.id)!
    console.log(`${Math.round(p.predictedKcal)} vs ${Math.round(t.actualKcal)} kcal (±${Math.round(p.bandHalfPct * 100)}%)`)
  }
  await db.close()
  if (scratch) rmSync(scratch, { recursive: true, force: true })

  const byStratum = metricsByStratum(predictions, truth)
  const baselines = JSON.parse(readFileSync(join(ROOT, 'eval/baselines.json'), 'utf8')) as Baselines
  const gate = evaluateGate(byStratum, baselines)
  const report = {
    generatedAt: new Date().toISOString(),
    provider,
    model,
    costUsd,
    overall: computeMetrics(predictions, truth),
    byStratum,
    byPathway: metricsByPathway(predictions, truth),
    errorVsPortionSlope: errorVsPortionSlope(predictions, truth),
    gate,
    // Strata with too few dishes stay "seeded" no matter how good they look.
    measurable: Object.fromEntries(Object.entries(byStratum).map(([s, m]) => [s, m.n >= MIN_N_FOR_MEASURED])),
    failures,
    predictions,
  }

  mkdirSync(join(ROOT, 'eval/reports'), { recursive: true })
  const out = join(ROOT, 'eval/reports', `${report.generatedAt.replace(/[:.]/g, '-')}.json`)
  writeFileSync(out, JSON.stringify(report, null, 2))

  const pct = (x: number) => `${(x * 100).toFixed(1)}%`
  console.log(`\nOverall  n=${report.overall.n}  MAPE ${pct(report.overall.mape)}  median ${pct(report.overall.medianApe)}  signed ${pct(report.overall.mspe)}  band coverage ${pct(report.overall.bandCoverage)}`)
  for (const [s, m] of Object.entries(byStratum)) {
    console.log(`  ${s.padEnd(22)} n=${String(m.n).padStart(2)}  MAPE ${pct(m.mape).padStart(6)}  coverage ${pct(m.bandCoverage).padStart(6)}${m.n < MIN_N_FOR_MEASURED ? '  (too few to call measured)' : ''}`)
  }
  console.log(`\nGate: ${gate.pass ? 'PASS' : 'FAIL'}`)
  for (const f of gate.failures) console.log(`  ✗ ${f}`)
  for (const w of gate.warnings) console.log(`  ! ${w}`)
  console.log(`\nCost ≈ $${costUsd.toFixed(3)} · ${failures.length} failed · report: ${out}`)
}

void main()
