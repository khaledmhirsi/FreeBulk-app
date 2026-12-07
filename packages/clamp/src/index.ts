import type { Item, Macros, VisionPayload } from '@nutai/core-schema'

/**
 * The deterministic sanity clamp.
 *
 * SPEC-accuracy-engine.md §3.4. **Always on. Every scan. Both inference paths.
 * Non-LLM. Near-zero cost. Never skippable.**
 *
 * This is the direct countermeasure to the most embarrassing documented failure in
 * this product category — an approximately 27-million-calorie output, observed
 * across two independent research passes. It ships BEFORE any LLM-based verifier,
 * not instead of one: a second model call to check the first model's arithmetic
 * costs money, adds latency, and can itself be wrong. Arithmetic cannot.
 *
 * A flag never silently deletes an item. It degrades it honestly — three effects,
 * all downstream of this function:
 *   (a) the flag is recorded on the log entry, for support and for the eval harness
 *   (b) the item's confidence is forced to the lowest band
 *   (c) a visible "please check this one" marker is surfaced in the UI
 *
 * Unlike the spec's reference implementation, this is PURE — it returns a new
 * payload rather than mutating its input. The eval harness replays the same
 * payload through multiple pipeline configurations, and in-place mutation would
 * silently contaminate run N+1 with run N's corrections.
 */

export const CLAMP_BOUNDS = {
  MEAL_KCAL: [0, 5000],
  ITEM_KCAL: [0, 3000],
  ITEM_GRAMS: [0.1, 3000],
  /**
   * Energy-density ceiling, in kcal per 100 g.
   *
   * The spec said 900, on the reasoning that "pure fat is ~884". REAL USDA DATA
   * DISAGREES: `Fat, beef tallow`, `Lard`, and every fish oil in SR Legacy are
   * listed at exactly **902 kcal/100 g**, because USDA applies a food-specific
   * Atwater factor of 9.02 kcal/g to fat rather than the rounded 9.
   *
   * At 900 this check false-positives on ordinary cooking fats — someone logging
   * a spoon of lard would be told their food is physically impossible. Raised to
   * 920, which clears the real 902 maximum with headroom while still catching the
   * failure classes this exists for: kJ reported as kcal (~4.2x), decimal slips,
   * and per-100g values reported as absolute.
   *
   * Found by the golden-query gate running against the actual corpus, which is
   * the entire argument for having that gate.
   */
  MAX_KCAL_PER_100G: 920,
  /** Atwater 4/4/9 may disagree with a stated calorie count by up to this fraction. */
  MACRO_ARITHMETIC_TOLERANCE: 0.15,
} as const

export type ClampFlagKind =
  | 'grams_out_of_bounds'
  | 'macro_arithmetic_mismatch'
  | 'impossible_energy_density'
  | 'item_kcal_out_of_bounds'
  | 'meal_kcal_out_of_bounds'
  | 'sugar_exceeds_carbs'

export interface ClampFlag {
  /** Item name, or null for meal-level flags. */
  item: string | null
  kind: ClampFlagKind
  /** The offending value as the model reported it. */
  original?: number
  /** What deterministic arithmetic produced instead. */
  derived?: number
}

export interface ClampResult {
  payload: VisionPayload
  flags: ClampFlag[]
}

/** Atwater factors. The arithmetic the model does not get to override. */
export function caloriesFromMacros(m: Pick<Macros, 'protein_g' | 'carbs_g' | 'fat_g'>): number {
  return 4 * m.protein_g + 4 * m.carbs_g + 9 * m.fat_g
}

function clampItem(item: Item, flags: ClampFlag[]): Item {
  let next: Item = item

  // 1. Grams out of bounds -> demote to null so the reconciliation ladder falls
  //    through to its other tiers. This is a demotion, not a deletion: ranks 0-4
  //    (packaged label, discrete count, personal prior, reference geometry,
  //    standard portion) are all still available and all outrank this value anyway.
  if (next.model_gram_estimate != null) {
    const [lo, hi] = CLAMP_BOUNDS.ITEM_GRAMS
    if (next.model_gram_estimate < lo || next.model_gram_estimate > hi) {
      flags.push({
        item: next.name,
        kind: 'grams_out_of_bounds',
        original: next.model_gram_estimate,
      })
      next = { ...next, model_gram_estimate: null }
    }
  }

  // 2. Macro arithmetic. 4/4/9 wins over whatever the model asserted.
  //
  //    This is the structural fix for the "macros don't add up to the calories"
  //    bug that users of the app we are replacing report constantly. We do not
  //    warn about the mismatch and display the model's number anyway - we replace
  //    the number. The macros are the more trustworthy signal because they are
  //    what the model actually reasoned about; the calorie figure is a summary it
  //    produced separately and often inconsistently.
  const m = next.fallback_macros_at_estimate
  const derived = caloriesFromMacros(m)
  if (
    m.calories_kcal > 0 &&
    Math.abs(derived - m.calories_kcal) / m.calories_kcal > CLAMP_BOUNDS.MACRO_ARITHMETIC_TOLERANCE
  ) {
    flags.push({
      item: next.name,
      kind: 'macro_arithmetic_mismatch',
      original: m.calories_kcal,
      derived,
    })
    next = { ...next, fallback_macros_at_estimate: { ...m, calories_kcal: derived } }
  }

  // 3. Item calorie ceiling. Checked against the post-reconciliation value, since
  //    step 2 may have just replaced it.
  const itemKcal = next.fallback_macros_at_estimate.calories_kcal
  const [kcalLo, kcalHi] = CLAMP_BOUNDS.ITEM_KCAL
  if (itemKcal < kcalLo || itemKcal > kcalHi) {
    flags.push({ item: next.name, kind: 'item_kcal_out_of_bounds', original: itemKcal })
  }

  // 4. Energy density. The single most useful check in the function: it catches
  //    unit confusion (kJ reported as kcal), decimal-place slips, and per-100g
  //    values reported as absolute - the failure classes that produce absurd
  //    numbers. Flag only; we do not invent a replacement density.
  if (next.model_gram_estimate != null && next.model_gram_estimate > 0) {
    const per100 = itemKcal / (next.model_gram_estimate / 100)
    if (per100 > CLAMP_BOUNDS.MAX_KCAL_PER_100G) {
      flags.push({ item: next.name, kind: 'impossible_energy_density', derived: per100 })
    }
  }

  return next
}

/**
 * Validate and correct a payload's arithmetic. Returns a NEW payload; the input is
 * never mutated.
 */
export function clamp(payload: VisionPayload): ClampResult {
  const flags: ClampFlag[] = []
  const items = payload.items.map((item) => clampItem(item, flags))

  // Meal-level ceiling. Note this sums the FALLBACK macros, which are only ever
  // displayed on the database-miss path - the real meal total is computed by
  // @nutai/totals from resolved per-100g rows. This bound exists to arm the
  // optional verifier pass (SPEC §3.8) and to catch a payload that is globally
  // absurd even when no single item breached its own ceiling.
  const mealKcal = items.reduce((sum, i) => sum + i.fallback_macros_at_estimate.calories_kcal, 0)
  const [mealLo, mealHi] = CLAMP_BOUNDS.MEAL_KCAL
  if (mealKcal < mealLo || mealKcal > mealHi) {
    flags.push({ item: null, kind: 'meal_kcal_out_of_bounds', original: mealKcal })
  }

  return { payload: { ...payload, items }, flags }
}

/**
 * Flags that arm the optional LLM verifier pass when the user has enabled it
 * (SPEC-accuracy-engine.md §3.8). Deliberately narrow: these two indicate the
 * model's output is not merely imprecise but internally incoherent.
 */
export function armsVerifierPass(flags: readonly ClampFlag[]): boolean {
  return flags.some(
    (f) => f.kind === 'impossible_energy_density' || f.kind === 'meal_kcal_out_of_bounds',
  )
}

/**
 * Numbers transcribed from a published source (web lookup, nutrition label,
 * barcode web fallback). They skip the vision clamp's corrections because
 * they are not estimates, but not its bounds: a kJ figure read as kcal, a
 * misread "1 g" serving or a hostile page must never be shown as a cited fact.
 */
export interface PublishedNutrition {
  /** Grams per serving, null when the source prints none. */
  serving_g: number | null
  calories_kcal: number
  protein_g: number
  carbs_g: number
  fat_g: number
  sugar_g?: number | null
  fiber_g?: number | null
}

/** Labels round each macro to the gram and calories to 5 or 10, so small items need absolute slack. */
const LABEL_ROUNDING_KCAL = 10

/** kJ = 4.184 kcal: a kJ figure read as kcal lands in this band of calories / Atwater. */
const KJ_AS_KCAL_RATIO: readonly [number, number] = [3.8, 4.6]
/** Below this Atwater total the kJ test is noise (light beer: 24 derived, 102 kcal from alcohol). */
const KJ_TEST_MIN_DERIVED_KCAL = 40

/** Every bound the published values break. Empty means plausible. */
export function publishedNutritionFlags(n: PublishedNutrition): ClampFlagKind[] {
  const values = [n.calories_kcal, n.protein_g, n.carbs_g, n.fat_g, n.serving_g ?? 0]
  if (values.some((v) => !Number.isFinite(v) || v < 0)) return ['macro_arithmetic_mismatch']

  const flags: ClampFlagKind[] = []
  const [gLo, gHi] = CLAMP_BOUNDS.ITEM_GRAMS
  if (n.serving_g != null && (n.serving_g < gLo || n.serving_g > gHi)) flags.push('grams_out_of_bounds')

  const [kLo, kHi] = CLAMP_BOUNDS.ITEM_KCAL
  if (n.calories_kcal < kLo || n.calories_kcal > kHi) flags.push('item_kcal_out_of_bounds')

  // Carbohydrate supplies 0-4 kcal/g (fibre, sugar alcohols) and alcohol adds energy with no macro,
  // so only two shapes are impossible: less energy than protein and fat alone, or the kJ signature.
  const derived = caloriesFromMacros(n)
  const slack = Math.max(CLAMP_BOUNDS.MACRO_ARITHMETIC_TOLERANCE * n.calories_kcal, LABEL_ROUNDING_KCAL)
  const ratio = n.calories_kcal / derived
  if (
    n.calories_kcal < 4 * n.protein_g + 9 * n.fat_g - slack ||
    (derived > KJ_TEST_MIN_DERIVED_KCAL && ratio >= KJ_AS_KCAL_RATIO[0] && ratio <= KJ_AS_KCAL_RATIO[1])
  ) {
    flags.push('macro_arithmetic_mismatch')
  }

  // Fibre is not compared: EU panels list carbohydrate without it.
  if (n.sugar_g != null && n.sugar_g > n.carbs_g + Math.max(1, 0.05 * n.carbs_g)) flags.push('sugar_exceeds_carbs')

  if (n.serving_g != null && n.serving_g > 0) {
    const per100 = (Math.max(n.calories_kcal, derived) - LABEL_ROUNDING_KCAL) / (n.serving_g / 100)
    if (per100 > CLAMP_BOUNDS.MAX_KCAL_PER_100G) flags.push('impossible_energy_density')
  }
  return flags
}

/** The options worth showing or applying; the rest are dropped, never corrected. */
export function plausiblePublished<T extends PublishedNutrition>(options: readonly T[]): T[] {
  return options.filter((o) => publishedNutritionFlags(o).length === 0)
}
