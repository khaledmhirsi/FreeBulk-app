import type { DbAdapter } from '@nutai/db-adapter'
import { makeFoodDb } from '@nutai/pipeline'
import type { FoodDb } from '@nutai/gram-engine'

/**
 * Bridge from the corpus's food_portions rows to the gram ladder's vocabulary.
 *
 * The ladder asks for 'per_unit', 'small' / 'medium' / 'large' (any serving of
 * that size, volume defaults included), and 'small_whole' / 'medium_whole' /
 * 'large_whole' (one whole item of that size, for discrete foods) — but USDA portion rows describe themselves in free text ("piece,
 * cooked", "cup slices", "steak"). The mapping below is deliberately
 * conservative: a portion we cannot classify is simply not offered, and the
 * ladder falls to a lower tier. A wrong per-unit weight would silently scale
 * every count-based estimate; a missing one just costs a little precision.
 */

/** Modifier words that mean "one of the thing itself". */
const UNIT_WORDS =
  /^(piece|slice|unit|each|link|wedge|steak|roast|fillet|patty|bar|cookie|egg|stick|sandwich|burrito|taco|drumstick|thigh|wing|breast|loaf|roll|bun|muffin|bagel|pancake|waffle|tortilla|cracker|chip|nugget|meatball|sausage|frank|hot dog|donut|doughnut)\b/i

// "extra small (less than 6\" long)" must not become 'small' — first-writer-wins
// would otherwise make every small banana 20% light.
const SIZE_WORDS: Array<['small' | 'medium' | 'large', RegExp]> = [
  ['small', /(?<!extra[\s-])\bsmall\b/i],
  ['medium', /\bmedium\b/i],
  ['large', /(?<!extra[\s-])\blarge\b/i],
]

/** What a pound of meat yields. A "unit" of it (52 g of chicken) is never one piece; a "piece" of it is one, when nothing better exists. */
const YIELD_OF_WEIGHT = /yield from [\d.]+\s*(?:lbs?|pounds?)\b/i
/** One piece scaled from a fractional row ("0.5 fillet", 178 g) above this is not a piece anyone eats as one. */
const MAX_SCALED_PIECE_G = 300

/** Volume and weight measures: never "one of the thing", never a size. */
const MEASURE_WORDS = /\b(cups?|tbsp|tablespoons?|tsp|teaspoons?|fl\.? ?oz|oz|ounces?|ml|liters?|quarts?|pints?|gallons?|grams?|g|lbs?|pounds?)\b/i

/** A row that IS a household measure, as opposed to one that merely mentions one. */
const HOUSEHOLD = /^(cup|tablespoon|tbsp|teaspoon|tsp|can|scoop|handful)s?\b/i

interface PortionRow {
  food_id: number
  measure_unit: string | null
  modifier: string | null
  amount: number | null
  gram_weight: number
  is_fndds_default: number
}

let cached: FoodDb | null = null

export async function loadFoodDb(nutritionDb: DbAdapter): Promise<FoodDb> {
  if (cached) return cached

  const rows = await nutritionDb.all<PortionRow>(
    'SELECT food_id, measure_unit, modifier, amount, gram_weight, is_fndds_default FROM food_portions WHERE gram_weight > 0',
  )

  const byFood = new Map<string, Record<string, number>>()
  /** Last resorts for per_unit, in order: one piece scaled from a row for another number of them
   * ("0.5 breast", 86 g), then the piece a pound of meat yields. */
  const scaledUnit = new Map<string, number>()
  const poundPiece = new Map<string, number>()
  const put = (foodId: number, key: string, grams: number) => {
    const id = String(foodId)
    const rec = byFood.get(id) ?? {}
    // First writer wins: rows arrive in corpus order, and the earliest portion
    // for a food is the most canonical one in USDA's own layout.
    if (rec[key] === undefined) rec[key] = grams
    byFood.set(id, rec)
  }

  for (const r of rows) {
    if (r.food_id == null) continue
    const desc = `${r.measure_unit ?? ''} ${r.modifier ?? ''}`.trim()

    // One whole thing of that size: "cup, large curd" is cottage cheese by volume,
    // and "2 large" is two of them — neither is what 'large' means to the ladder.
    const oneWhole = !MEASURE_WORDS.test(desc) && (r.amount == null || r.amount === 1)
    for (const [size, rx] of SIZE_WORDS) {
      if (oneWhole && rx.test(desc)) {
        put(r.food_id, size, r.gram_weight)
        put(r.food_id, `${size}_whole`, r.gram_weight)
      }
    }

    // A level household measure of THIS food ("cup", "tablespoon", "0.5 cup"),
    // for an amount the user stated in cups or spoons. Only a row that starts
    // with the measure: "serving 1/2 cup" and "package (2 cups)" are not one cup.
    const household = HOUSEHOLD.exec(desc.replace(/^undetermined\s+/i, ''))?.[1]?.toLowerCase()
    if (household) {
      // A can, a scoop and a handful have no size of their own: only a food
      // with such a row gets one ("can" of tuna, "scoop" of a branded powder).
      const key = household.startsWith('tab') || household === 'tbsp' ? 'tbsp' : household.startsWith('te') || household === 'tsp' ? 'tsp' : household
      put(r.food_id, key, r.gram_weight / (r.amount != null && r.amount > 0 ? r.amount : 1))
    }

    // "1 piece", "1 slice" — a unit weight, usable for count arithmetic. The
    // amount guard matters: "3 pieces" taken whole would make per_unit 3x too heavy.
    const unitish = UNIT_WORDS.test(r.modifier ?? '') || UNIT_WORDS.test(r.measure_unit ?? '')
    const one = r.amount == null || r.amount === 1
    const id = String(r.food_id)
    if (unitish && YIELD_OF_WEIGHT.test(desc)) {
      if (one && !/^unit\b/i.test(r.modifier ?? '') && !poundPiece.has(id)) poundPiece.set(id, r.gram_weight)
    } else if (unitish && one) {
      put(r.food_id, 'per_unit', r.gram_weight)
    } else if (unitish && r.amount! > 0 && r.gram_weight / r.amount! <= MAX_SCALED_PIECE_G && !scaledUnit.has(id)) {
      scaledUnit.set(id, r.gram_weight / r.amount!)
    }
  }

  // The FNDDS default portion is the best available stand-in for 'medium' when
  // nothing was labeled with a size word. Two keys, because "medium" means two
  // things: for a pile of rice a 1-cup default IS a medium serving; for an egg,
  // "1 cup, chopped" (136 g) is not a medium egg. `*_whole` keys only ever hold
  // one-whole-item weights, and the gram engine asks for them for discrete foods.
  for (const r of rows) {
    if (r.food_id == null || r.is_fndds_default !== 1) continue
    const rec = byFood.get(String(r.food_id))
    if (!rec || rec['medium'] === undefined) put(r.food_id, 'medium', r.gram_weight)
    const desc = `${r.measure_unit ?? ''} ${r.modifier ?? ''}`
    if (!MEASURE_WORDS.test(desc) && (r.amount == null || r.amount === 1)) {
      if (byFood.get(String(r.food_id))?.['medium_whole'] === undefined) put(r.food_id, 'medium_whole', r.gram_weight)
    }
  }

  // A food with sized wholes but no unit row ("1 large" egg, 50 g) still has a
  // per-unit weight: one medium, else one large, else one small, else one piece
  // scaled from a row for another number of them, else the piece a pound of meat
  // yields. Without this, "count:2" eggs could never use count arithmetic.
  for (const id of [...scaledUnit.keys(), ...poundPiece.keys()]) if (!byFood.has(id)) byFood.set(id, {})
  for (const [id, rec] of byFood) {
    if (rec['per_unit'] === undefined) {
      const unit = rec['medium_whole'] ?? rec['large_whole'] ?? rec['small_whole'] ?? scaledUnit.get(id) ?? poundPiece.get(id)
      if (unit !== undefined) rec['per_unit'] = unit
    }
  }

  cached = makeFoodDb(byFood)
  return cached
}

/** Test hook — the cache would otherwise leak between test files. */
export function _resetPortionCache(): void {
  cached = null
}
