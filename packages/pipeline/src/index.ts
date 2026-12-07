import { CLAMP_BOUNDS, clamp, type ClampFlag } from '@nutai/clamp'
import {
  AMOUNT_ML,
  QualitativeSizeZ,
  SCHEMA_VERSION,
  VisionPayloadZ,
  type IngredientRow,
  type Item,
  type LoggedMeal,
  type NutrientRow100g,
  type VisionPayload,
} from '@nutai/core-schema'
import {
  PROVISIONAL_MATCH,
  bandFromRow,
  computeBand,
  mealBand,
  type Band,
  type ComputeBandInput,
  type InferencePath,
  type MeasuredBaselines,
} from '@nutai/confidence'
import type { DbAdapter } from '@nutai/db-adapter'
import {
  estimateGrams,
  gramsFromPackAmount,
  type FoodDb,
  type PersonalPriors,
  type ResolvedRow,
} from '@nutai/gram-engine'
import { selectMealQuestions, selectQuestions, type SelectedQuestion } from '@nutai/repair'
import { loadFood, resolveByBarcode, resolveByText, type ResolvedFood } from '@nutai/resolver'
import { recomputeTotals, toDisplayTotals, type DisplayTotals } from '@nutai/totals'

/**
 * The pipeline — stages 4 through 9, wired.
 *
 * SPEC-accuracy-engine.md §1.1. This module is the seam where every other package
 * becomes one system, and it is deliberately PURE: it takes a VisionPayload and a
 * database handle and returns a ScanResult. It performs no network I/O, holds no
 * credentials, and touches no platform API.
 *
 * That purity is what lets the eval harness run the REAL pipeline — not a
 * reimplementation of it — against the golden set under plain Node. A harness that
 * scored raw model output would measure the wrong thing entirely, because most of
 * the accuracy lives in these stages rather than in the model call.
 *
 *   [3] INFERENCE          <- the caller does this; the ONLY path-divergent stage
 *   [4] EXTRACT + CLAMP    Zod validate, then the non-skippable sanity clamp
 *   [5] GRAMS              the reconciliation ladder
 *   [6] RESOLVE            barcode exact -> FTS5 -> six-signal scoring
 *   [7] TOTALS             pure arithmetic
 *   [8] CONFIDENCE         measured bands, structural widening, quadrature
 *   [9] RESULT + REPAIR    questions and pre-answered chips
 *
 * NOTHING AFTER STAGE 3 BRANCHES ON `path` except to render a badge and widen a
 * band. That is the entire point of the architecture: Path A and Path B converge
 * on one VisionPayload and share every line of code below it.
 */

export interface PipelineDeps {
  db: DbAdapter
  priors: PersonalPriors
  baselines: MeasuredBaselines
  path: InferencePath
  /** Barcode decoded on-frame, if any. Short-circuits resolution for that item. */
  barcode?: string | undefined
  /** Tight calorie budgets make the same absolute error matter more. */
  severityWeight?: number | undefined
  now: number
}

/** Everything a band needs except the row, kept so the band can follow the row through edits. */
export type BandInput = Omit<ComputeBandInput, 'row'>

/** A repair question, tied to the row it is about so answering it can narrow that row's band. */
export type ScanQuestion = SelectedQuestion & { rowId?: string }

export interface ResolvedItem {
  /** The row as first resolved. Edits live in `meal.ingredients`, matched by `row.id`. */
  row: IngredientRow
  /** The band as first computed. The live band is `recomputeAfterEdit(...).bands[row.id]`. */
  band: Band
  /** Present on photo estimates only. */
  bandInput?: BandInput
  /** How the food was matched, for the UI badge and for eval attribution. */
  resolution: 'barcode' | 'auto_accept' | 'disambiguate' | 'miss'
  /** Offered when resolution was ambiguous — the 3-5 candidate sheet. */
  candidates?: Array<{ foodId: string; name: string; brand: string | null; kcalPer100g: number | null }>
  gramPathway: string
  /** Set when two gram signals disagreed enough to become a question. */
  gramDisagreement?: { low: number; high: number }
}

export interface ScanResult {
  isFood: boolean
  refusalReason: string | null
  items: ResolvedItem[]
  meal: LoggedMeal
  totals: DisplayTotals
  mealBand: Band
  questions: ScanQuestion[]
  clampFlags: ClampFlag[]
  /** Items whose canonical key returned nothing — feeds the 5% upgrade trigger. */
  zeroHitCount: number
}

/** Adapts the nutrition corpus to the gram engine's narrow FoodDb interface. */
export function makeFoodDb(portionsByFood: ReadonlyMap<string, Record<string, number>>): FoodDb {
  return {
    fnddsPortionGrams(foodId, measure) {
      return portionsByFood.get(foodId)?.[measure] ?? null
    },
  }
}

export function snapshotFrom(food: ResolvedFood): NutrientRow100g {
  return {
    kcal: food.energyKcal ?? 0,
    protein_g: food.proteinG ?? 0,
    fat_g: food.fatG ?? 0,
    carbs_g: food.carbG ?? 0,
    // null means NOT REPORTED. Never a fabricated zero — USDA's own disclaimer is
    // explicit that a missing value means data were not supplied.
    fiber_g: food.fiberG,
    sugar_g: food.sugarG,
    sodium_mg: food.sodiumMg,
  }
}

/**
 * The MISS path.
 *
 * When resolution yields nothing acceptable, log the model's own
 * fallback_macros_at_estimate, flag is_estimate, and let the UI show the amber
 * "AI ESTIMATE" badge. This is the concrete mechanism behind the whole
 * accuracy-honesty position — and it is exactly what the incumbent's result screen
 * is confirmed never to show.
 */
function snapshotFromFallback(item: Item, grams: number, loggedGrams: number): NutrientRow100g {
  const m = item.fallback_macros_at_estimate
  // The model's macros are AT its gram estimate, not per 100 g. Convert, guarding
  // against a zero-gram estimate producing Infinity. A negative or non-finite value
  // (JSON 1e999 parses to Infinity) is no value: 0, or null where null is allowed.
  const at = (v: number) => (Number.isFinite(v) ? Math.max(0, v) : 0) * (grams > 0 ? 100 / grams : 0)
  const kcal = at(m.calories_kcal)
  const macroGrams = at(m.protein_g) + at(m.fat_g) + at(m.carbs_g)
  // The clamp only flags these; bound them here so the row stays loggable without
  // becoming the day: no more energy than pure fat, no more than 100 g of macros
  // per 100 g, no more than the item ceiling at the logged grams. Every value
  // shrinks by the same factor.
  const itemKcal = (kcal * loggedGrams) / 100
  const k = Math.min(
    1,
    CLAMP_BOUNDS.MAX_KCAL_PER_100G / (kcal || 1),
    100 / (macroGrams || 1),
    CLAMP_BOUNDS.ITEM_KCAL[1] / (itemKcal || 1),
  )
  const optional = (v: number | null) => (v == null || !Number.isFinite(v) ? null : at(v) * k)
  return {
    kcal: kcal * k,
    protein_g: at(m.protein_g) * k,
    fat_g: at(m.fat_g) * k,
    carbs_g: at(m.carbs_g) * k,
    fiber_g: optional(m.fiber_g),
    sugar_g: null,
    sodium_mg: optional(m.sodium_mg),
  }
}

/** One tablespoon of cooking oil, in grams. */
export const OIL_TBSP_G = 14

/**
 * A cooking oil row. Shared by the pipeline (absorbed frying oil) and by the oil
 * question's "A lot" answer, so both build the same row.
 */
export function oilRow(id: string, grams: number, gramPathway: IngredientRow['gramPathway']): IngredientRow {
  return {
    id,
    displayName: 'Cooking oil',
    sourceFoodId: null,
    grams,
    // Per 100 g of vegetable oil.
    nutrientSnapshot: { kcal: 884, protein_g: 0, fat_g: 100, carbs_g: 0, fiber_g: 0, sodium_mg: 0 },
    origin: 'assumption_filler',
    gramPathway,
    bandHalfPct: 0.5,
    isEstimate: true,
    assumptions: [{ type: 'oil_added', gramsEquiv: grams, userConfirmed: false }],
  }
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)

/** A 0–1 value. A model that writes 85 means 85%; anything else out of range is clamped. */
const unit = (v: unknown): unknown =>
  typeof v !== 'number' || !Number.isFinite(v) ? v : v >= 2 && v <= 100 ? v / 100 : Math.min(1, Math.max(0, v))

const size = (v: unknown): unknown => {
  if (typeof v !== 'string') return v
  const s = v.toLowerCase().replace(/\s+/g, '')
  return QualitativeSizeZ.safeParse(s).success ? s : 'medium'
}

function repairItem(item: unknown): unknown {
  if (!isObj(item)) return item
  const refs = item['visible_reference_objects']
  const container = item['container']
  const questions = item['clarifying_questions']
  const packUnit = item['pack_net_unit']
  const packAmount = item['pack_net_amount']
  // "mL" fails the enum; a 0 or negative amount is no amount, so it goes with its unit.
  const noPack = typeof packAmount === 'number' && packAmount <= 0
  return {
    ...item,
    ...(noPack
      ? { pack_net_amount: null, pack_net_unit: null }
      : typeof packUnit === 'string' ? { pack_net_unit: packUnit.toLowerCase() } : {}),
    qualitative_size: size(item['qualitative_size']),
    identification_confidence: unit(item['identification_confidence']),
    portion_confidence: unit(item['portion_confidence']),
    // A reference object without a usable box cannot anchor scale: drop it, keep the meal.
    visible_reference_objects: Array.isArray(refs)
      ? refs
          .filter((r) => !isObj(r) || (Array.isArray(r['bbox']) && r['bbox'].length === 4))
          .map((r) => (isObj(r) ? { ...r, confidence: unit(r['confidence']) } : r))
      : refs,
    container: isObj(container) ? { ...container, fill_fraction: unit(container['fill_fraction']) } : container,
    clarifying_questions: Array.isArray(questions) ? questions.slice(0, 2) : questions,
  }
}

/**
 * Value slips are repaired before validation: bounds, patterns and lengths are
 * stripped from every provider's wire schema, so no provider enforces them, and
 * one of them must demote a signal rather than discard a scan the user paid for.
 * Structure and enum values are left alone and still fail.
 */
function repairPayload(raw: unknown): unknown {
  if (!isObj(raw)) return raw
  const overall = raw['meal_overall']
  return {
    ...raw,
    schema_version: SCHEMA_VERSION,
    items: Array.isArray(raw['items']) ? raw['items'].map(repairItem) : raw['items'],
    meal_overall: isObj(overall)
      ? {
          ...overall,
          identification_confidence: unit(overall['identification_confidence']),
          portion_confidence: unit(overall['portion_confidence']),
        }
      : overall,
  }
}

/** Stage 4: Zod validation. Returns null when the payload is unusable. */
export function validatePayload(raw: unknown): VisionPayload | null {
  const parsed = VisionPayloadZ.safeParse(repairPayload(raw))
  return parsed.success ? parsed.data : null
}

/** Where an unusable payload broke, as field paths ("items.0.food_form"). Empty when it is usable. */
export function payloadIssues(raw: unknown): string[] {
  const parsed = VisionPayloadZ.safeParse(repairPayload(raw))
  return parsed.success ? [] : [...new Set(parsed.error.issues.map((i) => i.path.join('.') || 'payload'))]
}

export async function runPipeline(
  rawPayload: unknown,
  deps: PipelineDeps,
  foodDb: FoodDb,
): Promise<ScanResult | null> {
  // ---- [4] EXTRACT + CLAMP -------------------------------------------------
  const validated = validatePayload(rawPayload)
  if (!validated) return null

  const { payload, flags } = clamp(validated)

  if (!payload.is_food) {
    return {
      isFood: false,
      refusalReason: payload.refusal_reason,
      items: [],
      meal: emptyMeal(deps.now),
      totals: toDisplayTotals({ kcal: 0, protein_g: 0, fat_g: 0, carbs_g: 0, fiber_g: 0, sugar_g: 0, sodium_mg: 0 }),
      mealBand: { halfPct: 0, tier: 'none', reasons: [] },
      questions: [],
      clampFlags: flags,
      zeroHitCount: 0,
    }
  }

  const items: ResolvedItem[] = []
  let zeroHitCount = 0

  for (const [index, item] of payload.items.entries()) {
    // ---- [6a] Barcode short-circuit, before any estimation ------------------
    let food: ResolvedFood | null = null
    let resolution: ResolvedItem['resolution'] = 'miss'
    let candidates: ResolvedItem['candidates']
    let matchSpreadPct: number | undefined

    if (deps.barcode && index === 0) {
      food = await resolveByBarcode(deps.db, deps.barcode)
      if (food) resolution = 'barcode'
    }

    // ---- [5] GRAMS ----------------------------------------------------------
    // Run BEFORE text resolution, because portion plausibility is one of the six
    // scoring signals — the resolver wants to know we are looking at 150 g before
    // it decides whether "bouillon cube" is a plausible match.
    const resolvedRow: ResolvedRow | null = food
      ? { foodId: food.foodId, description: food.name, servingSizeG: food.servingSizeG }
      : null

    let gram = estimateGrams({
      item,
      priors: deps.priors,
      db: foodDb,
      resolved: resolvedRow,
      barcodeMatch: resolution === 'barcode',
    })

    // ---- [6b] Text resolution ------------------------------------------------
    if (!food) {
      const r = await resolveByText(deps.db, {
        canonicalFoodKey: item.canonical_food_key,
        observedBrand: item.brand,
        prepFacet: prepFacetFor(item),
        modelCategory: null,
        estimatedGrams: gram.grams,
      })
      if (r.zeroHit) zeroHitCount++

      if (r.outcome.kind === 'auto_accept') {
        food = await loadFood(deps.db, r.outcome.match.foodId)
        resolution = 'auto_accept'
      } else if (r.outcome.kind === 'disambiguate') {
        resolution = 'disambiguate'
        candidates = r.outcome.candidates.map((c) => ({
          foodId: c.foodId,
          name: c.name,
          brand: c.brand,
          kcalPer100g: c.energyKcal,
        }))
        // Take the top candidate provisionally so the user sees a number rather
        // than a blank while they decide. It is labeled, and one tap changes it.
        food = await loadFood(deps.db, r.outcome.candidates[0]?.foodId ?? '')
        // How far apart the foods it could be are, in energy per gram: the
        // uncertainty the user removes by picking one.
        const kcals = candidates.flatMap((c) => (c.kcalPer100g != null && c.kcalPer100g > 0 ? [c.kcalPer100g] : []))
        if (food?.energyKcal && kcals.length > 1) {
          matchSpreadPct = (Math.max(...kcals) - Math.min(...kcals)) / 2 / food.energyKcal
        }
      } else if (r.outcome.candidates?.length) {
        // Too weak to stand in for the food: keep the model's labelled estimate,
        // but still offer the nearest rows as a one-tap pick.
        candidates = r.outcome.candidates.map((c) => ({
          foodId: c.foodId,
          name: c.name,
          brand: c.brand,
          kcalPer100g: c.energyKcal,
        }))
      }
    }

    // ---- [5b] GRAMS, second pass, now that we know WHICH food ----------------
    // The first pass ran blind so the resolver could use its weight as a
    // plausibility signal. Without this pass the food-specific tiers — discrete
    // count (per-unit weight) and the FNDDS standard portion — can never fire for
    // a text-resolved item, and every photo scan falls to the model's own guess.
    if (food && resolution !== 'barcode') {
      gram = estimateGrams({
        item,
        priors: deps.priors,
        db: foodDb,
        resolved: { foodId: food.foodId, description: food.name, servingSizeG: food.servingSizeG },
        barcodeMatch: false,
      })
    }

    const isMiss = food == null
    const snapshot = food ? snapshotFrom(food) : snapshotFromFallback(
      item,
      item.model_gram_estimate != null && item.model_gram_estimate > 0 ? item.model_gram_estimate : gram.grams,
      gram.grams,
    )

    const row: IngredientRow = {
      id: `item-${index}`,
      displayName: item.name,
      sourceFoodId: food?.foodId ?? null,
      grams: gram.grams,
      nutrientSnapshot: snapshot,
      origin: resolution === 'barcode' ? 'barcode' : isMiss ? 'vision_model' : 'db_search',
      gramPathway: gram.pathway,
      bandHalfPct: gram.halfPct,
      isEstimate: isMiss,
      assumptions: [
        ...item.stated_assumptions.map((a) => ({ type: a, userConfirmed: false })),
        ...(gram.gPerMl != null ? [{ type: AMOUNT_ML, gPerMl: gram.gPerMl, userConfirmed: true }] : []),
        ...(resolution === 'disambiguate' ? [{ type: PROVISIONAL_MATCH, userConfirmed: false }] : []),
      ],
    }

    // ---- [8] CONFIDENCE ------------------------------------------------------
    const bandInput: BandInput = {
      item,
      baselines: deps.baselines,
      path: deps.path,
      hadClampFlag: flags.some((f) => f.item === item.name),
      // A stated amount ('user_edited') was never estimated: its band drops the whole
      // share of the estimate it stands in for, the model's guess (no photo measured it).
      estimatedPathway: gram.pathway === 'user_edited' ? 'model_guess' : gram.pathway,
      matchSpreadPct,
    }
    const band = computeBand({ ...bandInput, row })
    row.bandHalfPct = band.halfPct

    items.push({
      row,
      band,
      bandInput,
      resolution,
      ...(candidates ? { candidates } : {}),
      gramPathway: gram.pathway,
      ...(gram.surfaceDisagreementQuestion && gram.rivalGrams != null
        ? {
            gramDisagreement: {
              low: Math.min(gram.grams, gram.rivalGrams),
              high: Math.max(gram.grams, gram.rivalGrams),
            },
          }
        : {}),
    })

    // Absorbed frying oil is counted once, on its own row, so the fat macro moves
    // with it. Without a frying cue the matched food already carries typical oil.
    if (gram.addedOilGrams != null && gram.addedOilGrams > 0) {
      const oil = oilRow(`${row.id}-oil`, gram.addedOilGrams, gram.pathway)
      items.push({
        row: oil,
        band: bandFromRow(oil),
        resolution: 'miss',
        gramPathway: gram.pathway,
      })
    }
  }

  // ---- [7] TOTALS ----------------------------------------------------------
  const meal: LoggedMeal = {
    id: `meal-${deps.now}`,
    loggedAt: new Date(deps.now).toISOString(),
    ingredients: items.map((i) => i.row),
    portionEatenFraction: 1,
    engineId: 'nutai-pipeline-v1',
    promptVersion: null,
    schemaVersion: payload.schema_version,
    clampFlags: flags,
  }
  const totals = toDisplayTotals(recomputeTotals(meal))

  const banded = items.map((i) => ({
    kcal: (i.row.nutrientSnapshot.kcal * i.row.grams) / 100,
    band: i.band,
  }))

  // ---- [9] RESULT + REPAIR --------------------------------------------------
  // `items` also holds oil-filler rows, so look each payload item up by row id.
  const questionInputs = payload.items.map((item, i) => {
    const resolved = items.find((r) => r.row.id === `item-${i}`)
    const disagreement = resolved?.gramDisagreement
    return {
      item,
      amountFromPack: resolved?.gramPathway === 'packaged_exact' && gramsFromPackAmount(item) != null,
      ...(disagreement ? { gramDisagreement: disagreement } : {}),
      ...(deps.severityWeight != null ? { severityWeight: deps.severityWeight } : {}),
    }
  })
  // selectMealQuestions returns each item's questions in item order, so the
  // per-item counts recover which row every question is about.
  const selected = selectMealQuestions(questionInputs)
  let next = 0
  const perRow: ScanQuestion[] = questionInputs.flatMap((input, i) =>
    selectQuestions(input).map(() => ({ ...selected[next++]!, rowId: `item-${i}` })),
  )
  // "How much of it" has one answer, the meal's portionEatenFraction. So the meal
  // gets one such question, tied to no row: with one per item, answering the first
  // left the others saying "all of it", and any of them could reset the meal.
  const isPortion = (q: ScanQuestion) => q.question.id === 'portion_eaten'
  const portion = perRow.find((q) => isPortion(q) && q.state === 'highlighted') ?? perRow.find(isPortion)
  const questions: ScanQuestion[] = perRow.flatMap((q) => {
    if (!isPortion(q)) return [q]
    if (q !== portion) return []
    const { rowId: _row, ...mealWide } = q
    return [mealWide]
  })

  return {
    isFood: true,
    refusalReason: null,
    items,
    meal,
    totals,
    mealBand: mealBand(banded),
    questions,
    clampFlags: flags,
    zeroHitCount,
  }
}

function prepFacetFor(item: Item): string | null {
  if (item.cooking_method_cues.includes('grill_marks')) return 'grilled'
  if (item.cooking_method_cues.includes('deep_fried_color')) return 'fried'
  if (item.cooking_method_cues.includes('boiled')) return 'boiled'
  if (item.cooking_method_cues.includes('raw')) return 'raw'
  return null
}

function emptyMeal(now: number): LoggedMeal {
  return {
    id: `meal-${now}`,
    loggedAt: new Date(now).toISOString(),
    ingredients: [],
    portionEatenFraction: 1,
    engineId: 'nutai-pipeline-v1',
    promptVersion: null,
    schemaVersion: null,
    clampFlags: [],
  }
}

/**
 * Re-run stages 7-8 after ANY user edit.
 *
 * This is the whole repair loop. It is local, instant, free, and works offline on
 * both paths — because every row already carries its per-100 g snapshot, so an
 * edit is arithmetic rather than a reason to call a model again.
 */
export function recomputeAfterEdit(
  edited: LoggedMeal,
  items: readonly ResolvedItem[],
): {
  /** The meal, with each row's `bandHalfPct` set to the band it now shows, so the log stores it. */
  meal: LoggedMeal
  totals: DisplayTotals
  mealBand: Band
  /** Keyed by row id — never by position, which a removed row shifts. */
  bands: Record<string, Band>
} {
  const inputs = new Map(items.map((i) => [i.row.id, i.bandInput]))
  const bands: Record<string, Band> = {}
  const ingredients = edited.ingredients.map((row) => {
    const input = inputs.get(row.id)
    // A photo estimate is recomposed from the row as it stands now, so the band
    // reacts to what the user confirmed. Published facts replace the estimate.
    const band = input && row.origin !== 'web_lookup' ? computeBand({ ...input, row }) : bandFromRow(row)
    bands[row.id] = band
    return row.bandHalfPct === band.halfPct ? row : { ...row, bandHalfPct: band.halfPct }
  })
  const meal = { ...edited, ingredients }
  const banded = ingredients.map((row) => ({
    kcal: ((row.nutrientSnapshot.kcal * row.grams) / 100) * meal.portionEatenFraction,
    band: bands[row.id]!,
  }))
  return { meal, totals: toDisplayTotals(recomputeTotals(meal)), mealBand: mealBand(banded), bands }
}
