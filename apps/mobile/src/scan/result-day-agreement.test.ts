import { beforeEach, describe, expect, it } from 'vitest'
import type { IngredientRow, LoggedMeal } from '@nutai/core-schema'
import { migrate, type DbAdapter } from '@nutai/db-adapter'
import { openMemoryDb } from '@nutai/db-adapter/node'
import { addedKcal, mealTitle, toDisplayTotals, recomputeTotals } from '@nutai/totals'
import { getMealCore } from '../data/meals-core'
import { dayTotalsCore } from '../data/today-core'

const NOW = new Date(2026, 10, 27, 8).getTime()
const DATE = '2026-11-27'

function row(id: string, displayName: string, grams: number, s: IngredientRow['nutrientSnapshot']): IngredientRow {
  return {
    id, displayName, sourceFoodId: '7', grams, nutrientSnapshot: s, origin: 'db_search',
    gramPathway: 'fndds_standard_portion', bandHalfPct: 0.2, isEstimate: false, assumptions: [],
  }
}

// 3 eggs, 2 slices of toast, 1 banana: the rows' energy sums to 450 while Atwater on the rounded macros gives 455.
const meal: LoggedMeal = {
  id: 'm1', loggedAt: new Date(NOW).toISOString(), portionEatenFraction: 1, engineId: 'test',
  promptVersion: 'v', schemaVersion: '1', clampFlags: [],
  ingredients: [
    row('a', 'Eggs (whole)', 132, { kcal: 143, protein_g: 12.6, fat_g: 9.5, carbs_g: 0.7 }),
    row('b', 'Toast', 60, { kcal: 261, protein_g: 9, fat_g: 3.5, carbs_g: 48 }),
    row('c', 'Banana', 118, { kcal: 89, protein_g: 1.1, fat_g: 0.3, carbs_g: 22.8 }),
  ],
}

let db: DbAdapter
beforeEach(async () => {
  db = openMemoryDb()
  await migrate(db, NOW)
})

/** Mirrors repo.logMeal's writes: the snapshot columns the day total sums. */
async function logIt(m: LoggedMeal): Promise<number> {
  const r = await db.run(
    `INSERT INTO meals (logged_at, local_date, meal_slot, portion_eaten_fraction, analysis_status, engine_id, created_at)
     VALUES (?,?,?,?, 'complete', ?, ?)`,
    [NOW, DATE, 'breakfast', m.portionEatenFraction, m.engineId, NOW],
  )
  const id = Number(r.lastInsertRowId)
  let sort = 0
  for (const x of m.ingredients) {
    const s = x.nutrientSnapshot
    await db.run(
      `INSERT INTO log_items (meal_id, matched_food_id, matched_food_source, display_name, grams, gram_pathway, portion_source,
                              snap_energy_kcal, snap_protein_g, snap_fat_g, snap_carb_g, band_half_pct, assumptions_json, sort_order, logged_at)
       VALUES (?, 7, 'corpus', ?, ?, ?, ?, ?, ?, ?, ?, 0.2, '[]', ?, ?)`,
      [id, x.displayName, x.grams, x.gramPathway, x.origin, s.kcal, s.protein_g, s.fat_g, s.carbs_g, sort++, NOW],
    )
  }
  return id
}

describe('result screen kcal = logged meal = contribution to the day', () => {
  it('a three-item meal shows on the result exactly what the day total adds', async () => {
    const shown = addedKcal(meal)
    expect(shown).toBe(450)
    // The Atwater display figure is the number that used to disagree.
    expect(toDisplayTotals(recomputeTotals(meal)).kcal).not.toBe(shown)
    const mealId = await logIt(meal)
    expect(Math.round((await dayTotalsCore(db, DATE)).kcal)).toBe(shown)
    expect(Math.round((await getMealCore(db, mealId))!.kcal)).toBe(shown)
  })
})

describe('mealTitle', () => {
  it('names one, two, or the biggest plus a count', () => {
    expect(mealTitle([])).toBe('Your meal')
    expect(mealTitle([{ name: 'Eggs', kcal: 189 }])).toBe('Eggs')
    expect(mealTitle([{ name: 'Eggs', kcal: 189 }, { name: 'Toast', kcal: 157 }])).toBe('Eggs and Toast')
    expect(mealTitle([{ name: 'Toast', kcal: 157 }, { name: 'Eggs', kcal: 189 }])).toBe('Eggs and Toast')
    expect(mealTitle([{ name: 'Banana', kcal: 105 }, { name: 'Eggs', kcal: 189 }, { name: 'Toast', kcal: 157 }])).toBe('Eggs +2')
    // The emulator meal: eggs 88 g, chicken 150 g, milk 290 g, each at its own calories.
    const eaten = [
      { name: 'Eggs (whole)', kcal: 126 },
      { name: 'Chicken breast (cooked)', kcal: 247 },
      { name: 'Whole milk', kcal: 177 },
    ]
    expect(mealTitle(eaten)).toBe('Chicken breast (cooked) +2')
    expect(mealTitle([...eaten].reverse())).toBe('Chicken breast (cooked) +2')
  })
})
