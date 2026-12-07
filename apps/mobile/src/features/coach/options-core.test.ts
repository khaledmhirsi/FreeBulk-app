import { beforeEach, describe, expect, it } from 'vitest'
import type { IngredientRow } from '@nutai/core-schema'
import { migrate, type DbAdapter } from '@nutai/db-adapter'
import { openMemoryDb } from '@nutai/db-adapter/node'
import { localDate } from '../../data/date-utils'
import { logSavedMealCore, saveMealTemplateCore } from '../../data/saved-meals-core'
import { dayTotalsCore } from '../../data/today-core'
import {
  fastMealLogCountsCore,
  loggedSlotsCore,
  mergeOptions,
  recentOptionsCore,
  savedOptionsCore,
  usualSlotsCore,
  type MealOption,
} from './options-core'

const DAY = 86_400_000
/** Local noon, so "yesterday" and the lunch slot hold in any timezone. */
const NOON = new Date(2026, 10, 27, 12).getTime()
const TODAY = localDate(NOON)

// Synthetic rows: this test is about arithmetic agreeing with dayTotals, not about food.
const row = (name: string, grams: number, kcal: number, protein_g: number): IngredientRow => ({
  id: name,
  displayName: name,
  sourceFoodId: null,
  grams,
  nutrientSnapshot: { kcal, protein_g, fat_g: 1, carbs_g: 2 },
  origin: 'db_search',
  gramPathway: 'fndds_standard_portion',
  bandHalfPct: 0.1,
  isEstimate: false,
  assumptions: [],
})

let db: DbAdapter

beforeEach(async () => {
  db = openMemoryDb()
  await migrate(db, NOON)
})

describe('coach options from the user database', () => {
  it('a recent meal carries exactly the macros the day it was logged shows', async () => {
    const savedId = await saveMealTemplateCore(db, 'Usual lunch', [row('a', 150, 200, 20), row('b', 80, 100, 5)], NOON - 5 * DAY)
    await logSavedMealCore(db, savedId, NOON - DAY)

    const [recent] = await recentOptionsCore(db, TODAY)
    const day = await dayTotalsCore(db, localDate(NOON - DAY))
    expect(recent!.macros.kcal).toBeCloseTo(day.kcal)
    expect(recent!.macros.protein_g).toBeCloseTo(day.protein_g)
    expect(recent!.steps).toEqual([1])

    const [saved] = await savedOptionsCore(db)
    expect(saved!.macros).toEqual(recent!.macros)
    expect(saved!.savedMealId).toBe(savedId)

    // Same items: one suggestion, under the saved name.
    const merged = mergeOptions([saved!], [], [recent!])
    expect(merged.map((o: MealOption) => o.key)).toEqual([`saved:${savedId}`])
  })

  it('usual slots need a few days of history and ignore one-off slots', async () => {
    const savedId = await saveMealTemplateCore(db, 'm', [row('a', 100, 100, 10)], NOON - 10 * DAY)
    expect(await usualSlotsCore(db, TODAY)).toEqual([])

    for (let d = 1; d <= 5; d++) await logSavedMealCore(db, savedId, NOON - d * DAY) // lunch, five days
    await logSavedMealCore(db, savedId, NOON - DAY + 10 * 3_600_000) // one late snack
    expect(await usualSlotsCore(db, TODAY)).toEqual(['lunch'])

    expect(await loggedSlotsCore(db, TODAY)).toEqual([])
    await logSavedMealCore(db, savedId, NOON)
    expect(await loggedSlotsCore(db, TODAY)).toEqual(['lunch'])
  })

  it('counts how often a library meal was logged, by its foods, at any portion', async () => {
    const food = (id: string, grams: number): IngredientRow => ({ ...row(`food-${id}`, grams, 100, 10), sourceFoodId: id })
    const library = [
      { id: 'yogurt-oats', rows: [food('11', 300), food('12', 40)] },
      { id: 'tuna-rice', rows: [food('21', 107), food('22', 250)] },
    ]
    const half = await saveMealTemplateCore(db, 'Half yogurt bowl', [food('12', 20), food('11', 150)], NOON - 9 * DAY)
    await logSavedMealCore(db, half, NOON - 3 * DAY)
    await logSavedMealCore(db, half, NOON)
    // Same yogurt with something else is a different meal; so is anything older than the window.
    const other = await saveMealTemplateCore(db, 'Yogurt and fruit', [food('11', 300), food('99', 80)], NOON - 9 * DAY)
    await logSavedMealCore(db, other, NOON - DAY)
    const tuna = await saveMealTemplateCore(db, 'Tuna rice', [food('21', 107), food('22', 250)], NOON - 60 * DAY)
    await logSavedMealCore(db, tuna, NOON - 45 * DAY)

    expect([...(await fastMealLogCountsCore(db, library, TODAY))]).toEqual([['yogurt-oats', 2]])
  })
})
