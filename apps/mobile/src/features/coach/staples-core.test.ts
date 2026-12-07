import { describe, expect, it } from 'vitest'
import { FAST_MEALS, placeOf } from './fast-meals'
import {
  amountText,
  pickStapleMeals,
  portionsFor,
  roundUpToBuy,
  stapleGroupOf,
  stapleList,
  staplesText,
  stapleUnitFor,
  STAPLE_MEALS_PER_DAY,
  type StapleMeal,
} from './staples-core'

// Synthetic weights: this test is about aggregation and rounding, not food.
const meal = (id: string, place: StapleMeal['place'], rows: Array<[foodId: string, name: string, grams: number]>): StapleMeal => ({
  id,
  name: id,
  place,
  rows: rows.map(([sourceFoodId, displayName, grams]) => ({ sourceFoodId, displayName, grams })),
})

const A = meal('a', 'home', [['1', 'Greek yogurt, nonfat', 300], ['2', 'Oats, dry', 40]])
const B = meal('b', 'home', [['3', 'Tuna, canned in water', 107], ['4', 'White rice, cooked', 250]])
const C = meal('c', 'grab-and-go', [['1', 'Greek yogurt, nonfat', 170], ['5', 'Almonds', 28]])
const OUT = meal('out', 'eating-out', [['9', 'Grilled chicken sandwich', 230]])
const LIBRARY = [OUT, A, B, C]

describe('pickStapleMeals', () => {
  it('pinned first, then most logged, and never an eating-out meal', () => {
    const { meals, own } = pickStapleMeals(LIBRARY, new Set(['c', 'out']), new Map([['a', 2], ['b', 5]]))
    expect(own).toBe(true)
    expect(meals.map((m) => m.id)).toEqual(['c', 'b', 'a'])
  })

  it('tops up a single logged meal with best fits, so one shake is not the whole week', () => {
    const { meals, own, toppedUp } = pickStapleMeals(LIBRARY, new Set(), new Map([['c', 1]]))
    expect(own).toBe(true)
    expect(toppedUp).toBe(true)
    expect(meals.map((m) => m.id)).toEqual(['c', 'a', 'b'])
  })

  it('falls back to the best-fitting buyable meals, in the order given', () => {
    const { meals, own } = pickStapleMeals(LIBRARY, new Set(), new Map())
    expect(own).toBe(false)
    expect(meals.map((m) => m.id)).toEqual(['a', 'b', 'c'])
  })
})

describe('portionsFor', () => {
  it('deals out three meals a day and always adds up', () => {
    expect(portionsFor(2, 3)).toEqual([5, 4])
    expect(portionsFor(4, 7)).toEqual([6, 5, 5, 5])
    for (const days of [3, 5, 7]) {
      for (let n = 1; n <= 5; n++) expect(portionsFor(n, days).reduce((a, b) => a + b, 0)).toBe(days * STAPLE_MEALS_PER_DAY)
    }
  })
})

describe('stapleList', () => {
  it('adds the same food across meals, scales to the days, and rounds up to a buyable amount', () => {
    const sections = stapleList([A, C], 3) // 9 meals: A five times, C four
    const lines = sections.flatMap((s) => s.lines)
    const yogurt = lines.find((l) => l.key === '1')!
    expect(yogurt.grams).toBe(300 * 5 + 170 * 4)
    expect(yogurt.buyGrams).toBe(2500)
    expect(lines.find((l) => l.key === '2')).toMatchObject({ grams: 200, buyGrams: 200 })
    expect(lines.find((l) => l.key === '5')).toMatchObject({ grams: 112, buyGrams: 150 })
    for (const l of lines) expect(l.buyGrams).toBeGreaterThanOrEqual(l.grams)
    expect(sections.map((s) => s.group)).toEqual(['dairy', 'grains', 'pantry'])
  })

  it('more days never means less of anything', () => {
    const at = (days: number) => new Map(stapleList([A, B, C], days).flatMap((s) => s.lines).map((l) => [l.key, l.buyGrams]))
    const three = at(3)
    const seven = at(7)
    for (const [key, g] of three) expect(seven.get(key)!).toBeGreaterThanOrEqual(g)
  })

  it('no meals, no list', () => {
    expect(stapleList([], 5)).toEqual([])
  })

  it('shares as plain text', () => {
    expect(staplesText(stapleList([B], 3), 3)).toBe(
      ['Staples for 3 days of fast meals', 'Meat and Fish\n- Tuna, canned in water: 1 kg', 'Grains and Bread\n- White rice, cooked: 2.5 kg'].join('\n\n'),
    )
  })
})

describe('rounding and grouping', () => {
  it('rounds up in shop-sized steps and never down', () => {
    expect([1, 50, 120, 500, 501, 1950, 2001].map(roundUpToBuy)).toEqual([50, 50, 150, 500, 600, 2000, 2500])
    expect([150, 1000, 2500].map(amountText)).toEqual(['150 g', '1 kg', '2.5 kg'])
  })

  it('puts the library foods in the shop section a person would look in', () => {
    const cases: Array<[string, string]> = [
      ['Greek yogurt, nonfat', 'dairy'],
      ['Egg, hard-boiled', 'dairy'],
      ['Chocolate milk, lowfat', 'dairy'],
      ['Peanut butter', 'pantry'],
      ['Tuna, canned in water', 'meat-fish'],
      ['Rotisserie chicken breast', 'meat-fish'],
      ['Chili with beans, canned', 'pantry'],
      ['Black beans, canned', 'pantry'],
      ['White rice, cooked', 'grains'],
      ['Whole-wheat bread', 'grains'],
      ['Pineapple', 'fruit-veg'],
      ['Baked potato', 'fruit-veg'],
      ['Whey protein powder', 'pantry'],
      ['Olive oil', 'pantry'],
    ]
    for (const [name, group] of cases) expect(stapleGroupOf(name), name).toBe(group)
    // Every section is reachable from the real library's own labels.
    const groups = new Set(
      FAST_MEALS.filter((m) => placeOf(m.tags) !== 'eating-out').flatMap((m) => m.items.map((i) => stapleGroupOf(i.label))),
    )
    expect([...groups].sort()).toEqual(['dairy', 'fruit-veg', 'grains', 'meat-fish', 'pantry'])
  })
})

describe('units a shop sells in', () => {
  // The corpus's own portion rows (food_portions) for these foods.
  const MILK = stapleUnitFor([
    { measure_unit: 'cup', amount: 1, gram_weight: 244 },
    { measure_unit: 'quart', amount: 1, gram_weight: 976 },
  ])
  const EGG = stapleUnitFor([
    { measure_unit: 'cup, chopped', amount: 1, gram_weight: 136 },
    { measure_unit: 'large', amount: 1, gram_weight: 50 },
  ])
  const BANANA = stapleUnitFor([
    { measure_unit: 'small (6" to 6-7/8" long)', amount: 1, gram_weight: 101 },
    { measure_unit: 'medium (7" to 7-7/8" long)', amount: 1, gram_weight: 118 },
  ])

  it('reads a liquid from its quart row and a countable food from its unit row', () => {
    expect(MILK).toEqual({ kind: 'ml', gramsPerMl: 976 / 946.353 })
    expect(EGG).toEqual({ kind: 'count', gramsEach: 50, label: 'large' })
    expect(BANANA).toEqual({ kind: 'count', gramsEach: 118, label: 'medium' })
    // Rice has only a cup row: it stays in grams.
    expect(stapleUnitFor([{ measure_unit: 'cup', amount: 1, gram_weight: 158 }])).toBeNull()
  })

  it('milk in litres and eggs as a count, never kilograms; everything else still grams', () => {
    const shake = meal('s', 'home', [['m', 'Whole milk', 488], ['e', 'Egg, hard-boiled', 100], ['r', 'White rice, cooked', 250]])
    const lines = stapleList([shake], 3, new Map([['m', MILK!], ['e', EGG!]])).flatMap((s) => s.lines)
    const by = (k: string) => lines.find((l) => l.key === k)!
    // 9 meals: 4,392 g of milk is about 4,259 mL, bought as 4.5 L.
    expect(by('m').amount).toBe('4.5 L')
    expect(by('m').used).toBe('The meals use about 4,259 mL')
    // 900 g of egg at 50 g each: 18 large eggs.
    expect(by('e').amount).toBe('18 × large')
    expect(by('r').amount).toBe('2.5 kg')
    expect(by('r').used).toBe('The meals use 2,250 g')
  })

  it('grains on the list say cooked or dry', () => {
    const grains = FAST_MEALS.filter((m) => placeOf(m.tags) !== 'eating-out')
      .flatMap((m) => m.items.map((i) => i.label))
      .filter((l) => /\b(rice|pasta|oats?|quinoa|noodles?)\b/i.test(l))
    expect(grains.length).toBeGreaterThan(0)
    for (const l of grains) expect(l, l).toMatch(/cooked|dry/i)
  })
})
