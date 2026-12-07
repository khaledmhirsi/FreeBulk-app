import { beforeEach, describe, expect, it } from 'vitest'
import { migrate, type DbAdapter } from '@nutai/db-adapter'
import { openMemoryDb } from '@nutai/db-adapter/node'
import type { IngredientRow, LoggedMeal } from '@nutai/core-schema'
import { addedKcal } from '@nutai/totals'
import { dayTotalsCore } from './today-core'
import {
  deleteSavedMealCore,
  ingredientsAsEaten,
  listSavedMealsCore,
  logSavedMealCore,
  restoreSavedMealCore,
  saveMealTemplateCore,
  SavedMealNotFoundError,
  uncountSavedMealUseCore,
  UnmatchedRowsError,
} from './saved-meals-core'

let db: DbAdapter

const NOW = 1_754_100_000_000

const SAMPLE_INGREDIENTS: IngredientRow[] = [
  {
    id: 'r1',
    displayName: 'Rolled oats',
    sourceFoodId: '101',
    grams: 80,
    nutrientSnapshot: {
      kcal: 389,
      protein_g: 16.9,
      fat_g: 6.9,
      carbs_g: 66.3,
      fiber_g: 10.6,
      sugar_g: 0,
      sodium_mg: 2,
    },
    origin: 'db_search',
    gramPathway: 'fndds_standard_portion',
    bandHalfPct: 0.1,
    isEstimate: false,
    assumptions: [],
  },
  {
    id: 'r2',
    displayName: 'Blueberries',
    sourceFoodId: '102',
    grams: 100,
    nutrientSnapshot: {
      kcal: 57,
      protein_g: 0.7,
      fat_g: 0.3,
      carbs_g: 14.5,
      fiber_g: 2.4,
      sugar_g: 9.9,
      sodium_mg: 1,
    },
    origin: 'db_search',
    gramPathway: 'fndds_standard_portion',
    bandHalfPct: 0.1,
    isEstimate: false,
    assumptions: [],
  },
]

beforeEach(async () => {
  db = openMemoryDb()
  await db.exec('PRAGMA foreign_keys = ON;')
  await migrate(db, NOW)
})

describe('saveMealTemplateCore', () => {
  it('saves name and ingredients JSON with zero use_count', async () => {
    const id = await saveMealTemplateCore(db, 'Morning Oats', SAMPLE_INGREDIENTS, NOW)
    expect(id).toBeGreaterThan(0)

    const row = await db.get<{
      id: number
      name: string
      items_json: string
      use_count: number
      last_used_at: number | null
      created_at: number
    }>('SELECT * FROM saved_meals WHERE id = ?', [id])

    expect(row).toBeDefined()
    expect(row?.name).toBe('Morning Oats')
    expect(row?.use_count).toBe(0)
    expect(row?.last_used_at).toBeNull()
    expect(row?.created_at).toBe(NOW)

    const parsed = JSON.parse(row!.items_json) as IngredientRow[]
    expect(parsed).toHaveLength(2)
    expect(parsed[0]?.displayName).toBe('Rolled oats')
    expect(parsed[1]?.displayName).toBe('Blueberries')
  })

  it('falls back to "Saved Meal" for blank or whitespace names', async () => {
    const id = await saveMealTemplateCore(db, '   ', SAMPLE_INGREDIENTS, NOW)
    const row = await db.get<{ name: string }>('SELECT name FROM saved_meals WHERE id = ?', [id])
    expect(row?.name).toBe('Saved Meal')
  })
})

describe('saveMealTemplateCore refuses a row nobody matched to a food', () => {
  // An offline describe row: a weight, a name, no food and no numbers.
  const unmatched: IngredientRow = {
    ...SAMPLE_INGREDIENTS[0]!,
    id: 'r3',
    displayName: 'Chicken breast',
    sourceFoodId: null,
    grams: 200,
    nutrientSnapshot: { kcal: 0, protein_g: 0, fat_g: 0, carbs_g: 0, fiber_g: null, sugar_g: null, sodium_mg: null },
    gramPathway: 'user_edited',
  }

  it('saves nothing and names the rows, so relogging can never add "200 g, 0 kcal"', async () => {
    const err = await saveMealTemplateCore(db, 'Lunch', [...SAMPLE_INGREDIENTS, unmatched], NOW).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(UnmatchedRowsError)
    expect((err as UnmatchedRowsError).names).toEqual(['Chicken breast'])
    expect(await db.get<{ n: number }>('SELECT COUNT(*) AS n FROM saved_meals')).toEqual({ n: 0 })
  })

  it('refuses a matched row still waiting for an amount ("a handful of almonds" at 0 g)', async () => {
    const unweighed: IngredientRow = {
      ...SAMPLE_INGREDIENTS[0]!,
      displayName: 'Almonds (1 handful)',
      grams: 0,
      assumptions: [{ type: 'describe_amount_to_confirm', userConfirmed: false }],
    }
    const err = await saveMealTemplateCore(db, 'Snack', [unweighed], NOW).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(UnmatchedRowsError)
    expect((err as UnmatchedRowsError).names).toEqual(['Almonds (1 handful)'])
    // Once the user types a weight it saves.
    expect(await saveMealTemplateCore(db, 'Snack', [{ ...unweighed, grams: 30 }], NOW)).toBeGreaterThan(0)
  })

  it('still saves a row with numbers but no food id (a logged estimate), and a matched zero-calorie food', async () => {
    const estimate: IngredientRow = { ...unmatched, id: 'r4', nutrientSnapshot: { ...unmatched.nutrientSnapshot, kcal: 165, protein_g: 31 } }
    const water: IngredientRow = { ...unmatched, id: 'r5', displayName: 'Water', sourceFoodId: '9' }
    expect(await saveMealTemplateCore(db, 'Lunch', [estimate, water], NOW)).toBeGreaterThan(0)
  })
})

describe('listSavedMealsCore', () => {
  it('lists saved templates ordered by use_count DESC, last_used_at DESC', async () => {
    const id1 = await saveMealTemplateCore(db, 'Meal A', SAMPLE_INGREDIENTS, NOW)
    const id2 = await saveMealTemplateCore(db, 'Meal B', SAMPLE_INGREDIENTS, NOW + 1000)
    const id3 = await saveMealTemplateCore(db, 'Meal C', SAMPLE_INGREDIENTS, NOW + 2000)

    // Log Meal B twice and Meal C once
    await logSavedMealCore(db, id2, NOW + 3000)
    await logSavedMealCore(db, id2, NOW + 4000)
    await logSavedMealCore(db, id3, NOW + 5000)

    const list = await listSavedMealsCore(db)
    expect(list).toHaveLength(3)
    expect(list[0]?.id).toBe(id2)
    expect(list[0]?.useCount).toBe(2)
    expect(list[1]?.id).toBe(id3)
    expect(list[1]?.useCount).toBe(1)
    expect(list[2]?.id).toBe(id1)
    expect(list[2]?.useCount).toBe(0)
  })
})

describe('logSavedMealCore', () => {
  it('throws for non-existent saved meal ID', async () => {
    await expect(logSavedMealCore(db, 9999, NOW)).rejects.toThrow('Saved meal 9999 not found')
  })

  it('creates complete meal row and copied log_items snapshots in one transaction', async () => {
    const templateId = await saveMealTemplateCore(db, 'Power Bowl', SAMPLE_INGREDIENTS, NOW)

    const mealId = await logSavedMealCore(db, templateId, NOW + 60_000)
    expect(mealId).toBeGreaterThan(0)

    // Check meal row
    const meal = await db.get<{
      id: number
      analysis_status: string
      portion_eaten_fraction: number
      engine_id: string
      local_date: string
      meal_slot: string
    }>('SELECT * FROM meals WHERE id = ?', [mealId])

    expect(meal?.analysis_status).toBe('complete')
    expect(meal?.portion_eaten_fraction).toBe(1.0)
    expect(meal?.engine_id).toBe('saved-meal')

    // Check log_items
    const items = await db.all<{
      display_name: string
      grams: number
      snap_energy_kcal: number
      snap_protein_g: number
      snap_fiber_g: number | null
    }>('SELECT display_name, grams, snap_energy_kcal, snap_protein_g, snap_fiber_g FROM log_items WHERE meal_id = ? ORDER BY sort_order ASC', [mealId])

    expect(items).toHaveLength(2)
    expect(items[0]?.display_name).toBe('Rolled oats')
    expect(items[0]?.grams).toBe(80)
    expect(items[0]?.snap_energy_kcal).toBe(389)
    expect(items[0]?.snap_protein_g).toBe(16.9)
    expect(items[0]?.snap_fiber_g).toBe(10.6)

    expect(items[1]?.display_name).toBe('Blueberries')
    expect(items[1]?.grams).toBe(100)
    expect(items[1]?.snap_energy_kcal).toBe(57)

    // Check usage stats incremented on template
    const template = await db.get<{ use_count: number; last_used_at: number }>(
      'SELECT use_count, last_used_at FROM saved_meals WHERE id = ?',
      [templateId],
    )
    expect(template?.use_count).toBe(1)
    expect(template?.last_used_at).toBe(NOW + 60_000)
  })

  it('relogged meal contributes directly to DayTotals query with zero pending status', async () => {
    const templateId = await saveMealTemplateCore(db, 'Oatmeal', SAMPLE_INGREDIENTS, NOW)
    await logSavedMealCore(db, templateId, NOW)

    const totals = await db.get<{
      kcal: number
      protein_g: number
      pending_count: number
    }>(
      `SELECT
         SUM(li.snap_energy_kcal * li.grams / 100.0 * m.portion_eaten_fraction) AS kcal,
         SUM(li.snap_protein_g   * li.grams / 100.0 * m.portion_eaten_fraction) AS protein_g,
         (SELECT COUNT(*) FROM meals WHERE analysis_status IN ('captured','queued','analyzing')) AS pending_count
       FROM meals m
       JOIN log_items li ON li.meal_id = m.id
       WHERE m.analysis_status IN ('complete','manual')`,
    )

    // 80g of 389 kcal/100g = 311.2 kcal
    // 100g of 57 kcal/100g = 57.0 kcal
    // Total = 368.2 kcal
    expect(totals?.kcal).toBeCloseTo(368.2, 1)
    expect(totals?.pending_count).toBe(0)
  })
})

describe('deleteSavedMealCore', () => {
  it('deletes saved meal template', async () => {
    const id = await saveMealTemplateCore(db, 'To Delete', SAMPLE_INGREDIENTS, NOW)
    const before = await listSavedMealsCore(db)
    expect(before.some((m) => m.id === id)).toBe(true)

    await deleteSavedMealCore(db, id)

    const after = await listSavedMealsCore(db)
    expect(after.some((m) => m.id === id)).toBe(false)
  })
})

describe('restoreSavedMealCore', () => {
  it('puts a deleted Saved Meal back exactly, and running it twice adds nothing', async () => {
    const id = await saveMealTemplateCore(db, 'Oats and Banana', SAMPLE_INGREDIENTS, NOW)
    await logSavedMealCore(db, id, NOW + 1000)
    const before = await listSavedMealsCore(db)

    await deleteSavedMealCore(db, id)
    expect(await listSavedMealsCore(db)).toEqual([])

    await restoreSavedMealCore(db, before[0]!)
    await restoreSavedMealCore(db, before[0]!)
    expect(await listSavedMealsCore(db)).toEqual(before)
    expect(before[0]).toMatchObject({ id, useCount: 1, lastUsedAt: NOW + 1000 })
  })
})

describe('restoreSavedMealCore after another meal was saved', () => {
  it('brings the deleted meal back under a new id when a newer one took its id, once', async () => {
    const id = await saveMealTemplateCore(db, 'A', SAMPLE_INGREDIENTS, NOW)
    const [a] = await listSavedMealsCore(db)
    await deleteSavedMealCore(db, id)
    expect(await saveMealTemplateCore(db, 'B', SAMPLE_INGREDIENTS, NOW + 1)).toBe(id)

    await restoreSavedMealCore(db, a!)
    await restoreSavedMealCore(db, a!)
    expect((await listSavedMealsCore(db)).map((m) => m.name).sort()).toEqual(['A', 'B'])
  })
})

describe('undoing a saved-meal log', () => {
  it('puts the use count back, and never below zero', async () => {
    const id = await saveMealTemplateCore(db, 'Oats', SAMPLE_INGREDIENTS, NOW)
    await logSavedMealCore(db, id, NOW + 1)
    await uncountSavedMealUseCore(db, id)
    expect((await listSavedMealsCore(db))[0]!.useCount).toBe(0)
    await uncountSavedMealUseCore(db, id)
    expect((await listSavedMealsCore(db))[0]!.useCount).toBe(0)
  })

  it('logging a saved meal that was deleted fails with a clear, catchable error and writes nothing', async () => {
    const id = await saveMealTemplateCore(db, 'Oats', SAMPLE_INGREDIENTS, NOW)
    await deleteSavedMealCore(db, id)
    await expect(logSavedMealCore(db, id, NOW)).rejects.toBeInstanceOf(SavedMealNotFoundError)
    expect(await db.all('SELECT id FROM meals')).toEqual([])
  })
})

describe('a reviewed meal eaten in part', () => {
  it('a reviewed meal eaten half relogs at half', async () => {
    const meal: LoggedMeal = {
      id: 'm1',
      loggedAt: new Date(NOW).toISOString(),
      ingredients: SAMPLE_INGREDIENTS,
      portionEatenFraction: 0.5,
      engineId: 'test',
      promptVersion: null,
      schemaVersion: null,
      clampFlags: [],
    }
    const id = await saveMealTemplateCore(db, 'Half plate', ingredientsAsEaten(meal.ingredients, meal.portionEatenFraction), NOW)
    await logSavedMealCore(db, id, NOW)
    const day = await dayTotalsCore(db, new Date(NOW).toLocaleDateString('en-CA'))
    expect(Math.round(day.kcal)).toBe(addedKcal(meal))
    expect(ingredientsAsEaten(meal.ingredients, 1)).toBe(meal.ingredients)
  })
})

describe('logSavedMealCore slot', () => {
  const DINNER_TIME = new Date(2026, 11, 7, 19, 40).getTime()

  it('stamps the chosen slot, else the clock slot', async () => {
    const id = await saveMealTemplateCore(db, 'Morning Oats', SAMPLE_INGREDIENTS, NOW)
    const read = (m: number) => db.get('SELECT meal_slot, slot_chosen FROM meals WHERE id = ?', [m])
    expect(await read(await logSavedMealCore(db, id, DINNER_TIME, 'lunch'))).toEqual({ meal_slot: 'lunch', slot_chosen: 1 })
    expect(await read(await logSavedMealCore(db, id, DINNER_TIME))).toEqual({ meal_slot: 'dinner', slot_chosen: 0 })
  })
})
