import type { GramPathway } from '@nutai/core-schema'
import type { FoodCategory, MeasuredBaselines } from './index.js'

/**
 * The data behind "How accurate is this?".
 *
 * Every row says what the typical error is, whether that number was MEASURED by
 * our own harness or SEEDED from published studies, and where it came from.
 * A seeded number presented as measured is the exact dishonesty this product
 * exists to avoid, so `measured` is per-row and defaults to false.
 */

export interface DisclosureRow {
  key: string
  label: string
  /** Typical error either side, e.g. 0.25 → "±25%". 0 means exact. */
  halfPct: number
  measured: boolean
  source: string
}

export interface AccuracyDisclosure {
  /** True only when every row is measured. */
  fullyMeasured: boolean
  generatedAt: string | null
  /** How the portion size was worked out — the biggest source of error. */
  byPortionMethod: DisclosureRow[]
  /** What kind of food it is. */
  byFoodType: DisclosureRow[]
  /** How frontier models do on weighed meals in independent studies, for context. */
  externalReference: string
}

const PATHWAY_COPY: Record<GramPathway, { label: string; source: string }> = {
  packaged_exact: { label: 'From the package label', source: 'Label arithmetic; only FDA rounding rules (21 CFR 101.9(c)) add error' },
  user_edited: { label: 'You entered the amount', source: 'Your number, used as-is' },
  discrete_count: { label: 'Counted items (eggs, slices, pieces)', source: 'Per-item weight variation in USDA FNDDS portions' },
  personal_prior: { label: 'Your usual portion of this food', source: 'Spread of your own past corrections' },
  geometry_exact_ref: { label: 'Sized against a known object in frame', source: 'Reference-object geometry, exact-size references (card, coin)' },
  geometry_soft_ref: { label: 'Sized against a rough reference (hand, plate)', source: 'Reference-object geometry, variable-size references' },
  container_fill: { label: 'Estimated from how full a container is', source: 'Container volume × fill level × food density' },
  fndds_standard_portion: { label: 'Standard portion for this food', source: 'USDA FNDDS standard portions vs. real-world servings' },
  model_guess: { label: 'AI estimate of the amount', source: 'Fridolfsson 2025: frontier models 36–37% weight error on photographed meals' },
  clamped: { label: 'AI estimate corrected by a sanity limit', source: 'Estimates outside plausible ranges, pulled back to the limit' },
}

const CATEGORY_COPY: Record<FoodCategory, { label: string; source: string }> = {
  whole_food: { label: 'Single whole foods (fruit, eggs, bread)', source: 'Lo 2024: MAE 69 ± 35 kcal for single foods' },
  packaged_labeled: { label: 'Packaged food with a label', source: 'Label arithmetic; FDA rounding only' },
  simple_cooked: { label: 'Simple cooked dishes', source: 'Cooking yield and moisture loss tables (USDA)' },
  mixed_composite: { label: 'Mixed plates and dishes', source: 'Lo 2024: MAE 151 ± 125 kcal for mixed meals; Cinar 2026: up to 54% on complex plates' },
  hidden_fat_likely: { label: 'Fried or oil-heavy food', source: 'Oil absorption is 10–28% of weight and invisible in a finished dish' },
  liquid: { label: 'Drinks', source: 'Same-looking drinks vary widely (a 12 oz beer spans 4.2–10% ABV)' },
}

const EXTERNAL_REFERENCE =
  'In a Purdue controlled-feeding study with food weighed to 0.1 g (ACETADA), GPT-4o averaged 166 kcal off per meal, ' +
  'Claude 3.7 Sonnet 182 kcal, and Gemini 2.5 Pro 211 kcal. FreeBulk uses the model only to recognise foods; ' +
  'amounts and nutrition come from the methods above.'

function isMeasured(b: MeasuredBaselines, key: string): boolean {
  return (b.provenance[key] ?? b.provenance['all']) === 'measured'
}

const ORDER: GramPathway[] = [
  'packaged_exact',
  'user_edited',
  'discrete_count',
  'personal_prior',
  'geometry_exact_ref',
  'geometry_soft_ref',
  'container_fill',
  'fndds_standard_portion',
  'model_guess',
  'clamped',
]

export function accuracyDisclosure(b: MeasuredBaselines): AccuracyDisclosure {
  const byPortionMethod = ORDER.map((k) => ({
    key: k,
    label: PATHWAY_COPY[k].label,
    halfPct: b.pathwayHalfPct[k],
    measured: isMeasured(b, `pathway.${k}`),
    source: PATHWAY_COPY[k].source,
  }))
  const byFoodType = (Object.keys(CATEGORY_COPY) as FoodCategory[]).map((k) => ({
    key: k,
    label: CATEGORY_COPY[k].label,
    halfPct: b.categoryHalfPct[k],
    measured: isMeasured(b, `category.${k}`),
    source: CATEGORY_COPY[k].source,
  }))
  return {
    fullyMeasured: [...byPortionMethod, ...byFoodType].every((r) => r.measured),
    generatedAt: b.generatedAt,
    byPortionMethod,
    byFoodType,
    externalReference: EXTERNAL_REFERENCE,
  }
}
