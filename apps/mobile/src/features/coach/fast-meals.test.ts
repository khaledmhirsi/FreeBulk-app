import { existsSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { DbAdapter } from '@nutai/db-adapter'
import { openNodeDb } from '@nutai/db-adapter/node'
import {
  EATING_OUT_BAND_HALF_PCT,
  eatingOutSource,
  FAST_MEALS,
  HOME_BAND_HALF_PCT,
  placeOf,
  resolveFastMeals,
  sumMacros,
  type ResolvedFastMeal,
} from './fast-meals'
import { estimateReason } from '../../scan/estimates-core'

/**
 * The library against the REAL bundled corpus (same file, same skip rule as
 * packages/resolver's corpus test). No expected calorie or macro is typed here:
 * every assertion is a rule the computed numbers must satisfy.
 */
const DB_PATH = join(dirname(fileURLToPath(import.meta.url)), '../../../assets/nutrition.db')
const maybe = existsSync(DB_PATH) ? describe : describe.skip

maybe('fast meals against the real corpus', () => {
  let db: DbAdapter
  let meals: ResolvedFastMeal[]
  let missing: string[]

  beforeAll(async () => {
    db = openNodeDb(DB_PATH, { readonly: true })
    ;({ meals, missing } = await resolveFastMeals(db))
  })
  afterAll(async () => {
    await db.close()
  })

  it('every food id resolves, so no meal is dropped', () => {
    expect(missing).toEqual([])
    expect(meals).toHaveLength(FAST_MEALS.length)
  })

  it('has about 40 meals with unique ids', () => {
    expect(FAST_MEALS.length).toBeGreaterThanOrEqual(38)
    expect(new Set(FAST_MEALS.map((m) => m.id)).size).toBe(FAST_MEALS.length)
  })

  it('every label names the corpus row it points at', () => {
    // Guards a wrong FDC id: "Greek yogurt" must not silently resolve to a row about something else.
    for (const meal of meals) {
      meal.rows.forEach((row, i) => {
        const source = meal.sourceNames[i]!.toLowerCase()
        const words = row.displayName.toLowerCase().split(/[^a-z]+/).filter((w) => w.length > 2)
        expect(words.some((w) => source.includes(w.replace(/s$/, ''))), `${row.displayName} -> ${source}`).toBe(true)
      })
    }
  })

  it('every meal carries at least 20 g protein unless it is tagged as a snack', () => {
    for (const meal of meals) {
      if (meal.tags.includes('snack')) continue
      expect(meal.macros.protein_g, meal.name).toBeGreaterThanOrEqual(20)
    }
  })

  it('macros are the sum of the corpus rows, with energy that agrees with the macros', () => {
    for (const meal of meals) {
      expect(meal.macros).toEqual(sumMacros(meal.rows))
      expect(meal.macros.kcal, meal.name).toBeGreaterThan(0)
      // Atwater sanity: a mismatched row (per-serving values stored as per-100 g) would break this.
      const fromMacros = 4 * meal.macros.protein_g + 4 * meal.macros.carbs_g + 9 * meal.macros.fat_g
      expect(Math.abs(fromMacros - meal.macros.kcal) / meal.macros.kcal, meal.name).toBeLessThan(0.15)
    }
  })

  it('is tagged for filtering: one prep tag each, and every filter has meals', () => {
    for (const meal of meals) {
      // Someone else makes an eating-out meal: no prep tag, no prep time.
      expect(meal.tags.filter((t) => t === 'no-cook' || t === '5-min'), meal.name).toHaveLength(meal.place === 'eating-out' ? 0 : 1)
      expect(meal.prepMinutes, meal.name).toBeLessThanOrEqual(meal.place === 'eating-out' ? 0 : 5)
    }
    for (const tag of ['no-cook', '5-min', 'high-calorie', 'lean', 'portable', 'budget', 'vegetarian'] as const) {
      expect(meals.filter((m) => m.tags.includes(tag)).length, tag).toBeGreaterThanOrEqual(3)
    }
  })

  it('lean and high-calorie are derived from the computed macros, in every group', () => {
    for (const meal of FAST_MEALS) expect(meal.tags, meal.name).not.toContain('lean')
    for (const meal of meals) {
      const { kcal, protein_g } = meal.macros
      expect(meal.tags.includes('high-calorie'), meal.name).toBe(kcal >= 700)
      expect(meal.tags.includes('lean'), meal.name).toBe(kcal <= 450 && protein_g * 4 >= kcal * 0.35)
    }
    for (const place of ['eating-out', 'grab-and-go'] as const) {
      expect(meals.some((m) => m.place === place && m.tags.includes('lean')), place).toBe(true)
    }
  })

  it('every meal has one place, and the two away-from-home groups are stocked', () => {
    for (const meal of meals) expect(meal.place, meal.name).toBe(placeOf(meal.tags))
    expect(meals.filter((m) => m.place === 'eating-out').length).toBeGreaterThanOrEqual(20)
    expect(meals.filter((m) => m.place === 'grab-and-go').length).toBeGreaterThanOrEqual(10)
    expect(meals.filter((m) => m.place === 'home').length).toBeGreaterThanOrEqual(35)
  })

  it('eating out: generic rows only, a real meal of protein, and a wider band than a home meal', () => {
    expect(EATING_OUT_BAND_HALF_PCT).toBeGreaterThan(HOME_BAND_HALF_PCT)
    for (const meal of meals) {
      const out = meal.place === 'eating-out'
      for (const row of meal.rows) expect(row.bandHalfPct, meal.name).toBe(out ? EATING_OUT_BAND_HALF_PCT : HOME_BAND_HALF_PCT)
      // Logged eating-out rows stay "generic restaurant item" estimates even after the grams are typed.
      for (const row of meal.rows) expect(estimateReason(row), meal.name).toBe(out ? 'generic restaurant item' : 'portion estimated')
      if (!out) continue
      expect(meal.tags, meal.name).not.toContain('snack')
      expect(meal.macros.protein_g, meal.name).toBeGreaterThanOrEqual(20)
      // USDA writes brand rows in capitals (SUBWAY, McDONALD'S, KFC). None may back a generic order.
      for (const text of [meal.name, ...meal.sourceNames]) expect(text, meal.name).not.toMatch(/[A-Z]{3,}/)
      // Built around one of USDA's generic "Fast foods" / "Restaurant" rows. The one exception has no
      // such row in the corpus and is assembled from plain foods, which its detail sheet names.
      if (meal.id !== 'out-falafel-plate') expect(meal.sourceNames.some((n) => /^(Fast foods?|Restaurant),/i.test(n)), meal.name).toBe(true)
    }
  })

  it('eating-out copy follows the rows: generic order only when every row is a USDA restaurant row', () => {
    const generic = /^(Fast foods?|Restaurant),/i
    for (const meal of meals.filter((m) => m.place === 'eating-out')) {
      expect(eatingOutSource(meal), meal.name).toBe(meal.sourceNames.every((n) => generic.test(n)) ? 'generic' : 'assembled')
    }
    expect(eatingOutSource(meals.find((m) => m.id === 'out-falafel-plate')!)).toBe('assembled')
    expect(eatingOutSource(meals.find((m) => m.id === 'out-burrito-bowl')!)).toBe('assembled')
  })

  it('a breading-removed row says so, or someone eating the breading underestimates by a lot', () => {
    const meal = meals.find((m) => m.id === 'out-fried-chicken-skin-off')!
    expect(meal.sourceNames[0]).toMatch(/breading removed/i)
    expect(meal.rows[0]!.displayName).toMatch(/breading off/i)
    expect(meal.name).toMatch(/breading off/i)
  })

  it('grab and go: one item or a pair, nothing to prepare', () => {
    for (const meal of meals.filter((m) => m.place === 'grab-and-go')) {
      // A single item or a pair: nothing to assemble.
      expect(meal.rows.length, meal.name).toBeLessThanOrEqual(2)
      expect(meal.tags, meal.name).toContain('no-cook')
      expect(meal.tags, meal.name).toContain('portable')
    }
  })

})
