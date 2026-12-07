import { File } from 'expo-file-system'
import * as ImageManipulator from 'expo-image-manipulator'
import { SEEDED_BASELINES } from '@nutai/confidence'
import { VISION_WIRE_SCHEMA } from '@nutai/core-schema'
import type { PersonalPriors } from '@nutai/gram-engine'
import {
  anthropicWireSchema,
  buildDeviceTextBlocks,
  buildFixBlock,
  cheapestModel,
  modelOrCheapest,
  geminiWireSchema,
  openAiWireSchema,
  type ProviderId,
} from '@nutai/prompt'
import { payloadIssues, recomputeAfterEdit, runPipeline, snapshotFrom, validatePayload, type ScanResult } from '@nutai/pipeline'
import { loadFood } from '@nutai/resolver'
import { openNutritionDb } from '../db/expo-adapter'
import { loadFoodDb } from '../db/portions'
import { setting } from '../data/repo'
import { loadCredential, type StoredCredential } from '../inference/credentials'
import { errorText } from '../diagnostics/errors'
import { runScanWithFallback, runWebLookup, type ScanFailureKind } from '../inference/pathA/client'
import {
  addScanCost,
  applyCandidate,
  applyLabelRow,
  autoApplyWebOption,
  getPhase,
  setLabelNote,
  setPhase,
  setReviewFailure,
  setWebLookup,
  settledLookups,
  type ScanMeta,
  type ScanPhase,
} from './store'
import { beginDraft, discardCapture, draftExtras, markDraft, persistCapture, resolvePhoto, setDraftExtras, shrinkStored, storedPhotosSettled } from './capture'
import { MAX_SCAN_PHOTOS, type EngineId } from './capture-core'
import { applyPanels, panelKey, pickPanelFor, type LabelNote } from './panel-core'
import { capOcrLines } from '../ocr/ocr-core'
import { recognizeText } from '../ocr/ocr'
import { readLabel } from './label-core'
import { autoApplyIndex, lookupOnCheapest, lookupTargets, usableWebLookup, type PackAmount } from './lookup-core'
import { scanSequence } from './scan-seq-core'
import { finishDescribed, parseDescription } from './describe-core'
import { withPortionQuestion } from './review-core'
import { keepEdits } from './fix-core'
import { dropStatedAmounts, keepStatedAmountsIn } from './stated-core'

/**
 * The scan orchestrator — capture in, ready-to-review meal out.
 *
 * This file is the reason the shutter can navigate IMMEDIATELY: everything
 * here runs behind the result screen's progress states, and every exit is a
 * named phase — never a silent dead end. The sequence:
 *
 *   preparing    resize + EXIF-bake + base64 (local, fast)
 *   identifying  the one model call — the only stage that owns wall-clock time
 *   matching     the deterministic pipeline against the bundled USDA corpus
 *   ready        review screen, editable rows
 *   (background) web-search refinement for items the corpus missed
 *
 * D16 note: the refinement stage transcribes published nutrition facts with a
 * source URL. It replaces AI-estimate rows — the weakest rows on the screen —
 * with cited label data, and never touches a row the database already matched.
 */

const EMPTY_PRIORS: PersonalPriors = { get: () => null, containers: new Map() }

interface Shot {
  uri: string
  base64: string
  deviceText: string[]
}

/** Kept for retry, so a network blip does not re-run image preprocessing. The first shot is the meal's photo. */
let lastCapture: { photoUri: string; shots: Shot[] } | null = null

/** How many photos the scan behind this review holds; 0 when it is not the current capture. */
export function scanPhotoCount(photoUri: string | null): number {
  return lastCapture && lastCapture.photoUri === photoUri ? lastCapture.shots.length : 0
}

/** Which scan owns the screen: a scan that was left or replaced finishes without writing the phase or its draft. */
const scans = scanSequence()

type FailedPhase = Extract<ScanPhase, { kind: 'failed' }>

/**
 * Failures that will likely succeed later without the user changing anything.
 * Only these keep a draft 'queued' (pending). Everything else — an illegible
 * label, a refusal, a timeout that may have been billed — is 'failed': a
 * pending draft marks its day incomplete, which would cost the user rollover
 * and adaptive updates for a scan they already gave up on.
 */
const TRANSIENT = new Set(['offline', 'error-retryable'])

/**
 * Every failure goes through here so the draft row (the capture queue) always
 * matches what the screen says.
 */
function fail(p: FailedPhase): void {
  setPhase(p)
  if (p.photoUri) void markDraft(p.photoUri, p.failureKind && TRANSIENT.has(p.failureKind) ? 'queued' : 'failed')
}

/**
 * A scan a newer one replaced ends here: its draft says failed, so Home offers Try Again
 * instead of a spinner for up to 48 h. A newer scan of the same photo owns that draft.
 */
function dropStale(photoUri: string): void {
  const now = getPhase()
  if ('photoUri' in now && now.photoUri === photoUri) return
  void markDraft(photoUri, 'failed')
}

/** Copy the capture somewhere durable and open (or reuse) its draft row. */
async function begin(photoUri: string, engineId: EngineId): Promise<string> {
  // A scan reopened at once: the photo may still be being replaced by its smaller copy.
  await storedPhotosSettled()
  // A draft resumed after an iOS update stores a path into the old container; read its file where it is now.
  const durable = resolvePhoto(photoUri) ?? persistCapture(photoUri)
  await beginDraft(durable, engineId)
  return durable
}

function wireSchemaFor(provider: ProviderId): Record<string, unknown> {
  if (provider === 'anthropic') return anthropicWireSchema(VISION_WIRE_SCHEMA)
  if (provider === 'openai' || provider === 'openrouter') return openAiWireSchema(VISION_WIRE_SCHEMA)
  return geminiWireSchema(VISION_WIRE_SCHEMA)
}

/**
 * Why a reply that arrived could not be shown: the fields that broke, or the
 * error the phone raised while matching. Shown under the message so a failed
 * scan on someone's phone can be diagnosed from a screenshot.
 */
function unusableDetail(raw: unknown, crash: unknown, schemaRefused?: string): string {
  if (crash) return errorText(crash)
  const fields = payloadIssues(raw).slice(0, 3).join(', ')
  // The reply came from the retry without a schema: say so, with the provider's reason for refusing the schema.
  return schemaRefused ? `${fields}; no schema, refused with ${schemaRefused}` : fields
}

export async function preprocess(photoUri: string): Promise<string> {
  const ctx = ImageManipulator.ImageManipulator.manipulate(photoUri)
  // Resize BEFORE encoding — the order is what bounds memory, not the format.
  ctx.resize({ width: 1024 })
  try {
    const image = await ctx.renderAsync()
    try {
      const saved = await image.saveAsync({
        compress: 0.8,
        format: ImageManipulator.SaveFormat.JPEG,
        base64: true,
      })
      // saveAsync always writes a file to cache/ImageManipulator; only the base64 is used, so drop the file.
      try {
        new File(saved.uri).delete()
      } catch {
        /* the OS purges the cache anyway */
      }
      if (!saved.base64) throw new Error('preprocess produced no base64')
      return saved.base64
    } finally {
      image.release()
    }
  } finally {
    // Also what keeps ctx alive: Android cancels a render whose context was garbage-collected mid-await.
    ctx.release()
  }
}

async function prepareShot(uri: string): Promise<Shot> {
  const [base64, text] = await Promise.all([preprocess(uri), recognizeText(uri)])
  return { uri, base64, deviceText: capOcrLines(text) }
}

/** A list is a fresh capture; one URI is a retry or a reopen from Home, whose extra photos the draft remembers. */
export async function startScan(captured: string | readonly string[]): Promise<void> {
  const [capturedUri, ...rest] = typeof captured === 'string' ? [captured] : captured
  if (capturedUri == null) return
  const my = scans.begin()
  let photoUri: string
  try {
    photoUri = await begin(capturedUri, 'photo-scan')
  } catch (e) {
    // This scan already owns the screen: it must end in a named failure, never a spinner nobody will finish.
    if (scans.isCurrent(my)) {
      fail({ kind: 'failed', photoUri: capturedUri, code: 'MEAL-PHOTO-READ', detail: errorText(e), message: 'Could not read the photo. Try taking it again.', canRetry: false, mode: 'meal' })
    }
    return
  }
  if (!scans.isCurrent(my)) return dropStale(photoUri)
  setPhase({ kind: 'analyzing', photoUri, stage: 'preparing', mode: 'meal' })

  let extras: string[]
  if (typeof captured === 'string') {
    extras = (await draftExtras(photoUri).catch(() => [])).slice(0, MAX_SCAN_PHOTOS - 1)
  } else {
    extras = rest.slice(0, MAX_SCAN_PHOTOS - 1).map(persistCapture)
    await setDraftExtras(photoUri, extras).catch(() => undefined)
  }

  // One photo at a time, to bound memory.
  const shots: Shot[] = []
  try {
    shots.push(await prepareShot(photoUri))
  } catch (e) {
    if (!scans.isCurrent(my)) return dropStale(photoUri)
    fail({
      kind: 'failed',
      photoUri,
      code: 'MEAL-PHOTO-READ',
      detail: errorText(e),
      message: 'Could not read the photo. Try taking it again.',
      canRetry: false,
      mode: 'meal',
    })
    return
  }
  for (const uri of extras) {
    try {
      shots.push(await prepareShot(uri))
    } catch {
      /* only the meal's own photo can fail the scan */
    }
  }

  if (!scans.isCurrent(my)) return dropStale(photoUri)
  lastCapture = { photoUri, shots }
  // Every read of the originals is done; the copies kept with the meal are made small while the model answers.
  void shrinkStored(shots.map((s) => s.uri))
  await analyze(photoUri, shots, {}, my)
}

/** A failed meal opened from Home owns the screen: a scan still running finishes without replacing it. */
export function showFailedScan(p: FailedPhase): void {
  scans.begin()
  setPhase(p)
}

/** "Discard Scan", from the scan screen or a Home row: a scan of this photo still running is dropped (its reply changes nothing), then the draft and its photos go. */
export async function discardScan(photoUri: string): Promise<void> {
  const now = getPhase()
  if ('photoUri' in now && now.photoUri === photoUri) {
    scans.begin()
    setPhase({ kind: 'idle' })
  }
  await discardCapture(photoUri)
}

export async function retryScan(): Promise<void> {
  const current = getPhase()
  if (current.kind !== 'failed') return

  const photoUri = current.photoUri || lastCapture?.photoUri
  if (!photoUri) return

  if (lastCapture && lastCapture.photoUri === photoUri) {
    const my = scans.begin()
    setPhase({ kind: 'analyzing', photoUri, stage: 'identifying', mode: 'meal' })
    await analyze(photoUri, lastCapture.shots, {}, my)
  } else {
    await startScan(photoUri)
  }
}

interface AnalyzeOpts {
  /** Prepended context for a Fix Result pass. */
  fixBlock?: string
  /** The user's own correction text: the only words a stated amount may come from. */
  fixNote?: string
  /** Prior scan's meta, so the ledger bills one meal for both calls. */
  priorMeta?: { inputTokens: number; outputTokens: number; costUsd: number } | null
  /** Portion fraction to carry across a fix — user answers survive re-analysis. */
  keepFraction?: number
  /** The meal a Fix started from: its typed amounts and hand-picked foods are put back on the reply (see keepEdits). */
  keep?: Pick<ScanResult, 'items' | 'meal'>
  /** Where a failure goes instead of the failed screen: a failed Fix keeps the reviewed meal. */
  onFail?: (p: FailedPhase) => void
}

async function analyze(photoUri: string, shots: readonly Shot[], opts: AnalyzeOpts = {}, my = scans.begin()): Promise<void> {
  const live = () => scans.isCurrent(my)
  const end = (p: FailedPhase) => {
    if (live()) (opts.onFail ?? fail)(p)
  }
  // Once the reply is in, a throw is ours (matching, panels, totals), not a settings or key read.
  let replied = false
  try {
    const provider = (await setting('provider')) as ProviderId | 'none' | ''
    if (!provider || provider === 'none') {
      end({
        kind: 'failed',
        photoUri,
        code: 'MEAL-NO-KEY',
        message:
          'Photo scans need an API key. Add one in Profile, under Photo Scan. Search and manual logging work without one.',
        canRetry: false,
        failureKind: 'no-key',
        mode: 'meal',
      })
      return
    }

    const credential = await loadCredential(provider)
    if (!credential) {
      end({
        kind: 'failed',
        photoUri,
        code: 'MEAL-KEY-MISSING',
        message: 'Your saved key is missing. Re-enter it in Profile, under Photo Scan.',
        canRetry: false,
        failureKind: 'key-invalid',
        mode: 'meal',
      })
      return
    }

    const model = modelOrCheapest(provider, await setting('provider_model'))

    if (!live()) return
    setPhase({ kind: 'analyzing', photoUri, stage: 'identifying', mode: 'meal' })
    void markDraft(photoUri, 'analyzing')
    const outcome = await runScanWithFallback({
      provider,
      model,
      credential,
      imagesBase64: shots.map((s) => s.base64),
      localSignalsBlock: [opts.fixBlock ?? '', buildDeviceTextBlocks(shots.map((s) => s.deviceText))].filter(Boolean).join('\n\n'),
      jsonSchema: wireSchemaFor(provider),
    })

    if (!outcome.ok) {
      const canRetry = outcome.error.retryable || outcome.error.kind === 'timeout-ambiguous'
      end({
        kind: 'failed',
        photoUri,
        code: outcome.error.code,
        detail: outcome.error.detail,
        message: outcome.error.message,
        canRetry,
        failureKind: outcome.error.kind,
        mode: 'meal',
      })
      return
    }

    replied = true
    if (!live()) return
    setPhase({ kind: 'analyzing', photoUri, stage: 'matching', mode: 'meal' })

    // Only the user's own words state an amount: here, a Fix Result correction,
    // and only an amount that correction actually contains. On a plain photo
    // anything the model put there (a weight read off a package) is an estimate,
    // and must not be shown as "you entered the amount".
    const raw = opts.fixNote ? keepStatedAmountsIn(outcome.value.raw, opts.fixNote) : dropStatedAmounts(outcome.value.raw)

    let result: ScanResult | null = null
    let crash: unknown = null
    try {
      const nutritionDb = await openNutritionDb()
      const foodDb = await loadFoodDb(nutritionDb)
      result = await runPipeline(
        raw,
        {
          db: nutritionDb,
          priors: EMPTY_PRIORS,
          baselines: SEEDED_BASELINES,
          path: 'cloud',
          now: Date.now(),
        },
        foodDb,
      )
    } catch (e) {
      crash = e ?? 'unknown error'
    }

    if (!result) {
      end({
        kind: 'failed',
        photoUri,
        code: crash ? 'MEAL-MATCH-CRASH' : 'MEAL-REPLY-SHAPE',
        detail: unusableDetail(raw, crash, outcome.schemaRefused),
        message: crash
          ? 'The reply arrived, but matching it to foods failed on this phone. Try once more.'
          : 'The model answered in a shape we could not use. This one is on us. Try once more.',
        canRetry: true,
        failureKind: 'schema-violation',
        mode: 'meal',
      })
      return
    }

    if (!result.isFood) {
      end({
        kind: 'failed',
        photoUri,
        code: 'MEAL-NOT-FOOD',
        message: result.refusalReason || 'That photo does not look like food.',
        canRetry: false,
        mode: 'meal',
      })
      return
    }

    const rawItems = (raw as { items?: unknown } | null)?.items
    const panels = applyPanels(result, Array.isArray(rawItems) ? rawItems : [], shots.flatMap((s) => s.deviceText))
    result = panels.scan
    const edits = opts.keep ? keepEdits(result, opts.keep, opts.fixNote ?? '') : null
    if (edits) result = edits.scan
    // A portion answer kept through a Fix stays on screen even when the reply brings no portion question.
    result = { ...result, questions: withPortionQuestion(result.questions, opts.keepFraction ?? 1) }
    const re = recomputeAfterEdit({ ...result.meal, portionEatenFraction: opts.keepFraction ?? 1 }, result.items)
    result = { ...result, meal: re.meal, totals: re.totals, mealBand: re.mealBand }

    if (!live()) return
    setPhase({
      kind: 'ready',
      photoUri,
      result,
      bands: re.bands,
      meta: {
        provider,
        model,
        inputTokens: outcome.value.inputTokens + (opts.priorMeta?.inputTokens ?? 0),
        outputTokens: outcome.value.outputTokens + (opts.priorMeta?.outputTokens ?? 0),
        costUsd: outcome.value.costUsd + (opts.priorMeta?.costUsd ?? 0),
        promptVersion: outcome.value.promptVersion,
      },
      webLookups: {},
      mode: 'meal',
      printed: panels.printed,
    })

    // Fire-and-forget: refinement upgrades rows underneath the review screen.
    void refineMisses(result, raw, provider, model, credential, capOcrLines(shots.flatMap((s) => s.deviceText)), edits?.kept)
  } catch (e) {
    if (replied) {
      end({
        kind: 'failed',
        photoUri,
        code: 'MEAL-MATCH-CRASH',
        detail: errorText(e),
        message: 'The reply arrived, but matching it to foods failed on this phone. Try once more.',
        canRetry: true,
        failureKind: 'schema-violation',
        mode: 'meal',
      })
      return
    }
    // A settings or key read that throws (a keystore that cannot decrypt after a restore) must not leave a spinner.
    end({
      kind: 'failed',
      photoUri,
      code: 'MEAL-SETUP-READ',
      detail: errorText(e),
      message: 'Your AI settings could not be read. Check Photo Scan setup, then try again.',
      canRetry: true,
      // Shows Set Up Photo Scan: re-entering the key is what repairs a store that cannot be read.
      failureKind: 'key-invalid',
      mode: 'meal',
    })
  } finally {
    if (!live()) dropStale(photoUri)
  }
}

/** How many corpus misses we will pay to look up per scan. */
const MAX_LOOKUPS_PER_SCAN = 2

/**
 * Background refinement: every item the corpus missed gets one shot at being
 * upgraded from "AI estimate" to "transcribed from the brand's published
 * nutrition facts". One option auto-applies; several become a question card.
 */
async function refineMisses(
  result: ScanResult,
  rawPayload: unknown,
  provider: ProviderId,
  model: string,
  credential: StoredCredential,
  deviceText: readonly string[] = [],
  /** Rows whose food a Fix kept from the user's own pick: nothing to look up, and nothing to pay for twice. */
  keptRows: readonly string[] = [],
): Promise<void> {
  const payload = validatePayload(rawPayload)
  const mealId = result.meal.id
  // Two triggers: the corpus missed entirely, or the model saw a BRAND (a logo
  // counts — golden arches on the wrapper). A branded item that matched some
  // generic corpus row still deserves the brand's own published numbers.
  // A row read off its printed table already has the pack's own numbers.
  const unprinted = result.items.filter((r) => r.row.origin !== 'label_ocr' && !keptRows.includes(r.row.id))
  const misses = lookupTargets(unprinted, payload?.items ?? [], MAX_LOOKUPS_PER_SCAN)
  // A new meal: what the last one asked is of no use to Try Again.
  asked.clear()

  await Promise.all(
    misses.map(({ item, source }) =>
      lookUpRow(
        mealId,
        item.row.id,
        {
          itemName: source.name,
          brand: source.brand ?? null,
          visualContext: source.legible_label_text ?? null,
          packAmount: source.pack_net_amount != null && source.pack_net_unit != null ? { amount: source.pack_net_amount, unit: source.pack_net_unit } : null,
          deviceText,
        },
        { provider, model, credential },
        item.row.sourceFoodId,
      ),
    ),
  )
}

/** What one row's web lookup asks the provider. */
interface LookupAsk {
  itemName: string
  brand: string | null
  visualContext: string | null
  packAmount: PackAmount | null
  deviceText: readonly string[]
}

/** What each row's lookup last asked, by meal and row (row ids repeat across scans), so Try Again asks the same. */
const asked = new Map<string, LookupAsk>()

/**
 * One row's lookup, start to settled state. The row visibly upgrades from amber
 * AI-estimate to a cited source when one option is the match; otherwise the card asks.
 */
async function lookUpRow(
  mealId: string,
  rowId: string,
  ask: LookupAsk,
  ai: { provider: ProviderId; model: string; credential: StoredCredential },
  startFoodId: string | null,
): Promise<void> {
  asked.set(`${mealId}:${rowId}`, ask)
  setWebLookup(mealId, rowId, { status: 'running' })
  const lookup = await lookupOnCheapest((m) => runWebLookup(ai.provider, { model: m, ...ask }, ai.credential), {
    cheapest: cheapestModel(ai.provider).id,
    chosen: ai.model,
  })
  if (!lookup.ok) {
    setWebLookup(mealId, rowId, { status: 'failed', code: lookup.error?.code ?? lookup.error?.kind ?? 'LOOKUP-FAILED' })
    return
  }
  const found = usableWebLookup(lookup.raw)
  if (!found) {
    setWebLookup(mealId, rowId, { status: 'failed' })
    return
  }
  const appliedIndex = autoApplyIndex(found, ask.packAmount)
  const applied = appliedIndex != null && autoApplyWebOption(mealId, rowId, found.options[appliedIndex]!, found.source_url, startFoodId)
  setWebLookup(mealId, rowId, { status: 'done', result: found, appliedIndex: applied ? appliedIndex : null })
}

/** "Try Again" on a failed lookup card: the same question once more, at the user's own tap. */
export async function retryLookup(rowId: string): Promise<void> {
  const current = getPhase()
  if (current.kind !== 'ready' || current.webLookups[rowId]?.status !== 'failed') return
  const mealId = current.result.meal.id
  const row = current.result.meal.ingredients.find((r) => r.id === rowId)
  if (!row) return
  const ask = asked.get(`${mealId}:${rowId}`) ?? { itemName: row.displayName, brand: null, visualContext: null, packAmount: null, deviceText: [] }
  const ai = await activeProvider()
  if (!ai) return setWebLookup(mealId, rowId, { status: 'failed', code: 'LOOKUP-NO-KEY' })
  await lookUpRow(mealId, rowId, ask, ai, row.sourceFoodId)
}

/**
 * Fix Result — free-text correction with a minimal-delta contract.
 *
 * The re-analysis is seeded with the CURRENT ingredient state (including every
 * edit the user already made), and the instruction is explicit that items the
 * correction does not implicate must come back byte-identical. This is what
 * prevents the incumbent's canonical failure: re-analysis that deletes the
 * corrections you already made. Cost is merged so the ledger bills one meal.
 */
/**
 * Choose one of the "did you mean…" candidates the resolver offered for a row.
 * Offline and free: a local database read, no model call.
 */
export async function chooseCandidate(rowId: string, foodId: string): Promise<boolean> {
  const food = await loadFood(await openNutritionDb(), foodId)
  if (!food) return false
  applyCandidate(rowId, { foodId: food.foodId, nutrientSnapshot: snapshotFrom(food) })
  return true
}

/**
 * Whether "Fix result" can run for this phase. Only a meal-photo result can be
 * re-asked: described and barcode results have no meal photo behind them,
 * and `lastCapture` may still hold an EARLIER, unrelated photo — fixing against
 * it would bill a model call to describe the wrong meal.
 */
export function canFixScan(phase: ScanPhase = getPhase()): boolean {
  return (
    phase.kind === 'ready' &&
    (phase.mode ?? 'meal') === 'meal' &&
    lastCapture != null &&
    lastCapture.photoUri === phase.photoUri
  )
}

export async function fixScan(note: string): Promise<void> {
  const phase = getPhase()
  if (phase.kind !== 'ready' || !lastCapture || !canFixScan(phase)) return

  const fixBlock = buildFixBlock(
    phase.result.meal.ingredients.map((r) => `${r.displayName}: ${Math.round(r.grams)} g`),
    note,
  )

  const keepFraction = phase.result.meal.portionEatenFraction
  const priorMeta = phase.meta
  const photoUri = phase.photoUri ?? lastCapture.photoUri

  const my = scans.begin()
  setPhase({ kind: 'analyzing', photoUri, stage: 'identifying', mode: 'meal' })
  // A failed fix puts the reviewed meal back, every edit kept, and says why on it.
  // A label read the Fix interrupted is over: its note goes back to none, never a spinner.
  const printed = phase.printed && Object.fromEntries(Object.entries(phase.printed).map(([id, f]) => [id, f.label === 'reading' ? { ...f, label: null } : f]))
  const keepMeal = (f: FailedPhase) =>
    setPhase({
      ...phase,
      ...(printed ? { printed } : {}),
      webLookups: settledLookups(phase.webLookups),
      fixFailure: { code: f.code, message: f.message, ...(f.detail ? { detail: f.detail } : {}) },
    })
  await analyze(
    photoUri,
    lastCapture.shots,
    { fixBlock, fixNote: note.trim(), priorMeta, keepFraction, keep: phase.result, onFail: keepMeal },
    my,
  )
}

/** A photo scan under review, still the current capture, with a photo slot left. */
export function canAddLabelPhoto(phase: ScanPhase = getPhase()): boolean {
  return canFixScan(phase) && lastCapture!.shots.length < MAX_SCAN_PHOTOS
}

/** The label read in flight for each row, by meal and row, with the note the row had before it: Cancel puts that back. */
const labelReads = new Map<string, { was: LabelNote | null }>()

/**
 * "Cancel" beside "Reading the label…": the row gets its note back and Log It is released at
 * once. The request cannot be recalled, so its reply is ignored when it arrives (and still
 * billed to the meal if the provider answered).
 */
export function cancelLabelRead(rowId: string): void {
  const phase = getPhase()
  if (phase.kind !== 'ready') return
  const mealId = phase.result.meal.id
  const read = labelReads.get(`${mealId}:${rowId}`)
  if (!read) return
  labelReads.delete(`${mealId}:${rowId}`)
  setLabelNote(mealId, rowId, read.was)
}

/**
 * A photo of one row's nutrition table, added on the review screen. The same request as the scan
 * runs again with every photo, and only that row changes: the review never leaves the screen.
 * Every write is keyed by the meal id, so a reply for a meal the user left writes nothing.
 */
export async function addLabelPhoto(rowId: string, capturedUri: string): Promise<void> {
  const phase = getPhase()
  const facts = phase.kind === 'ready' ? phase.printed?.[rowId] : undefined
  if (phase.kind !== 'ready' || !facts || facts.label === 'reading' || !canAddLabelPhoto(phase)) return
  const capture = lastCapture!
  const mealId = phase.result.meal.id
  // This read, until it settles or is cancelled. A cancelled read writes nothing more to the screen.
  const mine = { was: facts.label }
  labelReads.set(`${mealId}:${rowId}`, mine)
  const live = () => labelReads.get(`${mealId}:${rowId}`) === mine
  const note = (label: LabelNote | null) => {
    if (live()) setLabelNote(mealId, rowId, label)
  }
  setLabelNote(mealId, rowId, 'reading')

  let shot: Shot
  try {
    shot = await prepareShot(persistCapture(capturedUri))
  } catch {
    note('unreadable')
    if (live()) labelReads.delete(`${mealId}:${rowId}`)
    return
  }
  // Re-checked with no await before the append, so two calls in flight cannot pass four photos.
  if (!live() || capture.shots.length >= MAX_SCAN_PHOTOS || lastCapture !== capture) {
    note(facts.label)
    if (live()) labelReads.delete(`${mealId}:${rowId}`)
    return
  }
  capture.shots = [...capture.shots, shot]
  await setDraftExtras(capture.photoUri, capture.shots.slice(1).map((s) => s.uri)).catch(() => undefined)

  // The photo stays with the scan only when its panel was applied.
  let applied = false
  try {
    const failed = (f: { code: string; message: string; detail?: string }) => {
      if (!live()) return
      setLabelNote(mealId, rowId, facts.label)
      setReviewFailure(mealId, { code: f.code, message: f.message, ...(f.detail ? { detail: f.detail } : {}), via: 'label' })
    }
    const ai = await activeProvider().catch(() => null)
    if (!ai) {
      failed({ code: 'MEAL-NO-KEY', message: 'Photo scans need an API key. Add one in Profile, under Photo Scan.' })
      return
    }
    // The paid request goes only for the meal still under review, and only for a read nobody cancelled.
    const before = getPhase()
    if (!live() || before.kind !== 'ready' || before.result.meal.id !== mealId) {
      note(facts.label)
      return
    }
    const shots = capture.shots
    const outcome = await runScanWithFallback({
      provider: ai.provider,
      model: ai.model,
      credential: ai.credential,
      imagesBase64: shots.map((s) => s.base64),
      localSignalsBlock: buildDeviceTextBlocks(shots.map((s) => s.deviceText)),
      jsonSchema: wireSchemaFor(ai.provider),
    })
    if (!outcome.ok) {
      failed(outcome.error)
      return
    }
    addScanCost(mealId, outcome.value)

    const now = getPhase()
    if (!live() || now.kind !== 'ready' || now.result.meal.id !== mealId) return
    const printed = now.printed ?? {}
    const usedKeys = new Set(
      Object.entries(printed).flatMap(([id, f]) => (id !== rowId && f.label === 'applied' && f.panelKey ? [f.panelKey] : [])),
    )
    const rawItems = (outcome.value.raw as { items?: unknown } | null)?.items
    const panel = pickPanelFor(Array.isArray(rawItems) ? rawItems : [], facts, { soleItem: Object.keys(printed).length === 1, usedKeys })
    const key = panelKey(panel)
    const read = key == null ? null : readLabel(panel, rowId, { pack: facts.pack, name: facts.name || null })
    if (!read?.ok || key == null) {
      setLabelNote(mealId, rowId, 'unreadable')
      return
    }
    applied = applyLabelRow(mealId, rowId, read, key)
    if (applied) void shrinkStored([shot.uri])
  } finally {
    if (!applied) {
      // A row removed during the read, or a throw, must not leave a spinner that blocks Log It.
      const after = getPhase()
      if (live() && after.kind === 'ready' && after.result.meal.id === mealId && after.printed?.[rowId]?.label === 'reading') setLabelNote(mealId, rowId, facts.label)
      capture.shots = capture.shots.filter((s) => s !== shot)
      await setDraftExtras(capture.photoUri, capture.shots.slice(1).map((s) => s.uri)).catch(() => undefined)
    }
    if (live()) labelReads.delete(`${mealId}:${rowId}`)
  }
}

// ---------------------------------------------------------------------------
// Describe — a meal in words, typed or dictated
// ---------------------------------------------------------------------------

/** The provider, key and model a scan would use right now, or null when none is set up. */
async function activeProvider(): Promise<{ provider: ProviderId; credential: StoredCredential; model: string } | null> {
  const provider = (await setting('provider')) as ProviderId | 'none' | ''
  if (!provider || provider === 'none') return null
  const credential = await loadCredential(provider)
  if (!credential) return null
  return { provider, credential, model: modelOrCheapest(provider, await setting('provider_model')) }
}

/** Whether "Estimate" can ask the user's AI provider, or only the offline match is available. */
export async function canDescribeWithAi(): Promise<boolean> {
  return (await activeProvider()) != null
}

export type DescribeOutcome =
  | { ok: true }
  | { ok: false; message: string; code: string; detail?: string; failureKind?: ScanFailureKind | 'no-key' }

/**
 * A described meal, to the same review screen a photo scan reaches.
 *
 * SYNCHRONOUS, with no draft row, on purpose. A photo scan writes a draft
 * because the photo cannot be retaken once the plate is empty. A sentence can
 * be: the describe screen keeps the text through any failure and stores it
 * until the meal is logged, so an app kill costs one tap on Estimate. A draft
 * would also need somewhere to keep the text (drafts are keyed by photo), and
 * an open draft marks its day incomplete for a request that takes seconds.
 * So failures are RETURNED to the screen that owns the text, never put in the
 * scan phase.
 *
 *   'ai'       the user's provider reads the text (same prompt, schema and
 *              client as a photo scan, with zero images)
 *   'offline'  the deterministic parser: no key, no network, no model
 *
 * Everything after that is the photo scan's own pipeline: resolver, gram
 * engine, clamp, bands.
 */
export async function describeMeal(text: string, via: 'ai' | 'offline'): Promise<DescribeOutcome> {
  const description = text.trim()
  if (!description) return { ok: false, code: 'DESCRIBE-EMPTY', message: 'Write what you ate first.' }
  const startedAt = scans.mark()

  let raw: unknown
  let meta: ScanMeta | null = null
  let ai: Awaited<ReturnType<typeof activeProvider>> = null
  let schemaRefused: string | undefined

  if (via === 'offline') {
    raw = parseDescription(description)
    if (!raw) return { ok: false, code: 'DESCRIBE-NO-FOOD', message: 'No food found in that. Try “200 g chicken breast, 1 cup rice”.' }
  } else {
    ai = await activeProvider()
    if (!ai) {
      return {
        ok: false,
        code: 'DESCRIBE-NO-KEY',
        message: 'Estimating from a description uses your AI provider, and no API key is set up. Add one, or use the offline match.',
        failureKind: 'no-key',
      }
    }
    const outcome = await runScanWithFallback({
      provider: ai.provider,
      model: ai.model,
      credential: ai.credential,
      imagesBase64: [],
      localSignalsBlock: '',
      description,
      jsonSchema: wireSchemaFor(ai.provider),
    })
    if (!outcome.ok) {
      // The client's copy is written for photos; these two need their own words.
      const message =
        outcome.error.kind === 'content-refusal'
          ? 'Your provider declined to read this description.'
          : outcome.error.kind === 'offline'
            ? 'No connection to your AI provider. Your text is still here: try again, or use the offline match.'
            : outcome.error.message
      return { ok: false, code: outcome.error.code, detail: outcome.error.detail, message, failureKind: outcome.error.kind }
    }
    // A model can set an amount the user never wrote ("some rice" -> 350 g); keep only what the text says.
    raw = keepStatedAmountsIn(outcome.value.raw, description)
    schemaRefused = outcome.schemaRefused
    meta = {
      provider: ai.provider,
      model: ai.model,
      inputTokens: outcome.value.inputTokens,
      outputTokens: outcome.value.outputTokens,
      costUsd: outcome.value.costUsd,
      promptVersion: outcome.value.promptVersion,
    }
  }

  let piped: ScanResult | null = null
  let crash: unknown = null
  try {
    const nutritionDb = await openNutritionDb()
    piped = await runPipeline(
      raw,
      { db: nutritionDb, priors: EMPTY_PRIORS, baselines: SEEDED_BASELINES, path: 'cloud', now: Date.now() },
      await loadFoodDb(nutritionDb),
    )
  } catch (e) {
    crash = e ?? 'unknown error'
  }
  if (!piped) {
    return {
      ok: false,
      code: crash ? 'DESCRIBE-MATCH-CRASH' : via === 'offline' ? 'DESCRIBE-OFFLINE-SHAPE' : 'DESCRIBE-REPLY-SHAPE',
      detail: unusableDetail(raw, crash, schemaRefused),
      message:
        via === 'offline' || crash
          ? 'The food database could not be read. Try again.'
          : 'Your provider answered in a shape we could not use. Try once more, or use the offline match.',
      failureKind: 'schema-violation',
    }
  }
  if (!piped.isFood || piped.items.length === 0) {
    return { ok: false, code: 'DESCRIBE-NOT-FOOD', message: piped.refusalReason || 'That does not read as food or drink. Name what you ate and how much.' }
  }

  const described = finishDescribed(piped, {
    engineId: via === 'offline' ? 'describe-offline' : 'describe-ai',
    promptVersion: meta?.promptVersion ?? null,
    requirePicks: via === 'offline',
  })
  const re = recomputeAfterEdit(described.meal, described.items)
  // Takes over the screen only now it has a meal to show: a description that fails leaves a running scan in charge,
  // and one that finishes after a newer scan started leaves that scan on screen.
  if (scans.beganSince(startedAt)) {
    return { ok: false, code: 'DESCRIBE-REPLACED', message: 'A newer scan is open, so this description was not shown. Your text is still here.' }
  }
  scans.begin()
  setPhase({
    kind: 'ready',
    photoUri: null,
    result: { ...described, meal: re.meal, totals: re.totals, mealBand: re.mealBand },
    bands: re.bands,
    meta,
    webLookups: {},
    mode: 'text',
  })

  // Same background refinement as a photo scan: items the corpus missed.
  if (ai) void refineMisses(described, raw, ai.provider, ai.model, ai.credential)
  return { ok: true }
}

/**
 * Free-text "Other" answer on a question card: one more search, seeded with
 * what the user typed.
 */
export async function lookupOther(rowId: string, typed: string): Promise<void> {
  const current = getPhase()
  if (current.kind !== 'ready') return
  const mealId = current.result.meal.id
  const before = current.webLookups[rowId]
  const startFoodId = current.result.meal.ingredients.find((r) => r.id === rowId)?.sourceFoodId ?? null
  // A failed search says so, and keeps the options already found (and paid for).
  const failed = (code?: string) =>
    setWebLookup(
      mealId,
      rowId,
      before?.status === 'done' ? { ...before, otherFailed: code ?? 'LOOKUP-NOT-FOUND' } : { status: 'failed', ...(code ? { code } : {}) },
    )

  const ai = await activeProvider()
  if (!ai) return failed('LOOKUP-NO-KEY')
  setWebLookup(mealId, rowId, { status: 'running' })
  const lookup = await lookupOnCheapest(
    (m) => runWebLookup(ai.provider, { model: m, itemName: typed, brand: null }, ai.credential),
    { cheapest: cheapestModel(ai.provider).id, chosen: ai.model },
  )
  if (!lookup.ok) return failed(lookup.error?.code ?? lookup.error?.kind ?? 'LOOKUP-FAILED')
  const found = usableWebLookup(lookup.raw)
  if (!found) return failed()
  const appliedIndex = autoApplyIndex(found, null)
  const applied = appliedIndex != null && autoApplyWebOption(mealId, rowId, found.options[appliedIndex]!, found.source_url, startFoodId)
  setWebLookup(mealId, rowId, { status: 'done', result: found, appliedIndex: applied ? appliedIndex : null })
}
