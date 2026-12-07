import type { IngredientRow } from '@nutai/core-schema'
import type { FastMealPlace } from './fast-meals'

/**
 * The staples list: the short shop that makes a no-cook week possible.
 *
 * Derived, never typed: the meals come from what the user pinned or logs most,
 * the amounts from those meals' own ingredient weights times the portions the
 * period needs, rounded up to something a shop sells.
 *
 * Pure TypeScript, no React Native imports: tested under Node.
 */

export const STAPLE_DAYS = [3, 5, 7] as const
/** The plan the list covers: this many fast meals a day, rotating through the chosen meals. */
export const STAPLE_MEALS_PER_DAY = 3
/** More meals than this stops being a short list. */
const MAX_STAPLE_MEALS = 5
/** With nothing pinned or logged, the list starts from this many best-fitting meals. */
const DEFAULT_STAPLE_MEALS = 4

export interface StapleMeal {
  id: string
  name: string
  place: FastMealPlace
  rows: ReadonlyArray<Pick<IngredientRow, 'sourceFoodId' | 'displayName' | 'grams'>>
}

/**
 * Which meals the list is built from: pinned first, then the most logged,
 * topped up with best-fitting meals to a short rotation (`toppedUp`).
 * `own` is false when the user has neither and the best-fitting meals stand in.
 * Eating out is never on a shopping list.
 */
export function pickStapleMeals<M extends StapleMeal>(
  /** The library, best fit for this user's day first. */
  byFit: readonly M[],
  pinned: ReadonlySet<string>,
  logCounts: ReadonlyMap<string, number>,
): { meals: M[]; own: boolean; toppedUp: boolean } {
  const buyable = byFit.filter((m) => m.place !== 'eating-out')
  const logged = buyable
    .filter((m) => !pinned.has(m.id) && (logCounts.get(m.id) ?? 0) > 0)
    .sort((a, b) => logCounts.get(b.id)! - logCounts.get(a.id)!)
  const own = [...buyable.filter((m) => pinned.has(m.id)), ...logged].slice(0, MAX_STAPLE_MEALS)
  if (own.length === 0) return { meals: buyable.slice(0, DEFAULT_STAPLE_MEALS), own: false, toppedUp: false }
  // One or two own meals would repeat all week (15 of one shake for 5 days): fill with best fits.
  const fill = buyable.filter((m) => !own.includes(m)).slice(0, Math.max(0, DEFAULT_STAPLE_MEALS - own.length))
  return { meals: [...own, ...fill], own: true, toppedUp: fill.length > 0 }
}

/** Portions of each meal over the period: the day's meals dealt out in turn, earlier meals getting the remainder. */
export function portionsFor(mealCount: number, days: number): number[] {
  const total = days * STAPLE_MEALS_PER_DAY
  return Array.from({ length: mealCount }, (_, i) => Math.floor(total / mealCount) + (i < total % mealCount ? 1 : 0))
}

export type StapleGroup = 'dairy' | 'meat-fish' | 'grains' | 'fruit-veg' | 'pantry'

export const STAPLE_GROUP_TITLES: Record<StapleGroup, string> = {
  dairy: 'Dairy and Eggs',
  'meat-fish': 'Meat and Fish',
  grains: 'Grains and Bread',
  'fruit-veg': 'Fruit and Veg',
  pantry: 'Pantry',
}

/** Loose shop sections by name. Order matters: "peanut butter" must not reach dairy, "pineapple" is fruit either way. */
const GROUP_PATTERNS: ReadonlyArray<[StapleGroup, RegExp]> = [
  ['pantry', /peanut|protein powder|trail mix|bean|chickpea|lentil/],
  ['meat-fish', /chicken|turkey|\bham\b|beef|jerky|tuna|salmon|sardine|shrimp|steak/],
  ['dairy', /yogurt|milk|cheese|mozzarella|\begg/],
  ['grains', /\boat|granola|bread|bagel|tortilla|pita|\brice|quinoa/],
  ['fruit-veg', /banana|blueberr|apple|avocado|spinach|potato|edamame/],
]

export function stapleGroupOf(name: string): StapleGroup {
  const n = name.toLowerCase()
  return GROUP_PATTERNS.find(([, re]) => re.test(n))?.[0] ?? 'pantry'
}

/** Up to the next amount a shop sells: 50 g steps to half a kilo, 100 g steps to 2 kg, then half kilos. Never down. */
export function roundUpToBuy(grams: number): number {
  const step = grams <= 500 ? 50 : grams <= 2000 ? 100 : 500
  return Math.ceil(grams / step) * step
}

export function amountText(grams: number): string {
  return grams < 1000 ? `${grams} g` : `${Number((grams / 1000).toFixed(1))} kg`
}

const mlText = (ml: number) => (ml < 1000 ? `${ml} mL` : `${Number((ml / 1000).toFixed(1))} L`)

/** How a food is bought, from the corpus's own portion rows. Null: by weight. */
export type StapleUnit = { kind: 'ml'; gramsPerMl: number } | { kind: 'count'; gramsEach: number; label: string }

export interface PortionRow {
  measure_unit: string | null
  amount: number | null
  gram_weight: number
}

const ML_PER_QUART = 946.353
const ML_PER_FL_OZ = 29.5735
/** One whole thing, in USDA's words: "large" (an egg), "medium" (a banana), "slice", "bagel", "pita, large", "tortilla". */
const UNIT_ROW = /^(medium|large|slice|bagel|tortilla|pita)\b/i

/**
 * A liquid (USDA gives it a quart or fl oz row) is bought by volume; a food with
 * a whole-unit row by count, preferring "medium" as the typical size. Anything
 * else stays in grams.
 */
export function stapleUnitFor(rows: readonly PortionRow[]): StapleUnit | null {
  const one = rows.filter((r) => (r.amount ?? 1) === 1 && r.gram_weight > 0)
  const quart = one.find((r) => r.measure_unit === 'quart')
  const floz = one.find((r) => r.measure_unit === 'fl oz')
  if (quart) return { kind: 'ml', gramsPerMl: quart.gram_weight / ML_PER_QUART }
  if (floz) return { kind: 'ml', gramsPerMl: floz.gram_weight / ML_PER_FL_OZ }
  const units = one.filter((r) => UNIT_ROW.test(r.measure_unit ?? ''))
  const unit = units.find((r) => /^medium/i.test(r.measure_unit!)) ?? units[0]
  if (!unit) return null
  return { kind: 'count', gramsEach: unit.gram_weight, label: unit.measure_unit!.split('(')[0]!.trim() }
}

export interface StapleLine {
  /** Stable per food: the checklist's key. */
  key: string
  name: string
  /** What the meals actually use over the period. */
  grams: number
  /** `grams` rounded up to a purchasable amount. */
  buyGrams: number
  /** What to buy, in the unit a shop sells it in: "4.5 L", "18 × large", "2.5 kg". */
  amount: string
  /** What the meals use, in the same unit. */
  used: string
}

export interface StapleSection {
  group: StapleGroup
  title: string
  lines: StapleLine[]
}

/** One line per food across all the meals, grouped by shop section, biggest amount first. Empty sections are left out. */
export function stapleList(
  meals: readonly StapleMeal[],
  days: number,
  /** By `sourceFoodId`, from `stapleUnitFor`. Foods missing here are listed by weight. */
  units: ReadonlyMap<string, StapleUnit> = new Map(),
): StapleSection[] {
  const portions = portionsFor(meals.length, days)
  const byFood = new Map<string, { name: string; grams: number }>()
  meals.forEach((meal, i) => {
    for (const row of meal.rows) {
      const key = row.sourceFoodId ?? row.displayName
      const line = byFood.get(key) ?? { name: row.displayName, grams: 0 }
      line.grams += row.grams * portions[i]!
      byFood.set(key, line)
    }
  })

  const groups = Object.keys(STAPLE_GROUP_TITLES) as StapleGroup[]
  return groups.flatMap((group): StapleSection[] => {
    const lines = [...byFood]
      .filter(([, l]) => stapleGroupOf(l.name) === group)
      .map(([key, l]) => ({ key, name: l.name, grams: l.grams, buyGrams: roundUpToBuy(l.grams), ...unitText(l.grams, units.get(key)) }))
      .sort((a, b) => b.buyGrams - a.buyGrams || a.name.localeCompare(b.name))
    return lines.length > 0 ? [{ group, title: STAPLE_GROUP_TITLES[group], lines }] : []
  })
}

function unitText(grams: number, unit: StapleUnit | undefined): { amount: string; used: string } {
  if (unit?.kind === 'ml') {
    const ml = grams / unit.gramsPerMl
    return { amount: mlText(roundUpToBuy(ml)), used: `The meals use about ${Math.round(ml).toLocaleString('en-US')} mL` }
  }
  if (unit?.kind === 'count') {
    return { amount: `${Math.ceil(grams / unit.gramsEach - 1e-9)} × ${unit.label}`, used: `The meals use ${Math.round(grams).toLocaleString('en-US')} g` }
  }
  return { amount: amountText(roundUpToBuy(grams)), used: `The meals use ${Math.round(grams).toLocaleString('en-US')} g` }
}

/** The list as plain text, for the share sheet. */
export function staplesText(sections: readonly StapleSection[], days: number): string {
  const body = sections.map((s) => [s.title, ...s.lines.map((l) => `- ${l.name}: ${l.amount}`)].join('\n'))
  return [`Staples for ${days} days of fast meals`, ...body].join('\n\n')
}
