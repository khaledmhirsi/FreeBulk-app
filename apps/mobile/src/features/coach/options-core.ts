import type { IngredientRow } from '@nutai/core-schema'
import type { DbAdapter } from '@nutai/db-adapter'
import { mealIngredientsCore, recentMealsCore } from '../../data/meals-core'
import { listSavedMealsCore } from '../../data/saved-meals-core'
import { addDays } from '../../data/today-core'
import { sumMacros, type ResolvedFastMeal } from './fast-meals'
import type { Candidate } from './next-up-core'

/**
 * What the coach can suggest, read from the user's own data: saved meals,
 * recently eaten meals, and the fast-meals library. One shape for all three,
 * with macros always summed from the rows a log would write.
 *
 * DB-only, no React Native imports: tested under Node against a real SQLite.
 */

export interface MealOption extends Candidate {
  /** One portion, as the rows a log writes. */
  rows: IngredientRow[]
  savedMealId?: number
  /** The logged meal "log again" copies. */
  recentMealId?: number
  fast?: ResolvedFastMeal
}

const signature = (rows: readonly IngredientRow[]) =>
  rows.map((r) => `${r.displayName}\u001f${Math.round(r.grams)}`).sort().join('\u001e')

export function fastOption(meal: ResolvedFastMeal): MealOption {
  return { key: `fast:${meal.id}`, source: 'fast', name: meal.name, macros: meal.macros, rows: meal.rows, fast: meal }
}

export async function savedOptionsCore(h: DbAdapter): Promise<MealOption[]> {
  const saved = await listSavedMealsCore(h)
  return saved.flatMap((m): MealOption[] => {
    const rows = JSON.parse(m.itemsJson) as IngredientRow[]
    return rows.length > 0
      ? [{ key: `saved:${m.id}`, source: 'saved', name: m.name, macros: sumMacros(rows), rows, savedMealId: m.id }]
      : []
  })
}

/** Recently eaten meals, most useful first (see recentMealsCore). Offered only as eaten: a relog is an exact copy. */
export async function recentOptionsCore(h: DbAdapter, today: string): Promise<MealOption[]> {
  const recents = await recentMealsCore(h, today)
  return Promise.all(
    recents.map(async (r): Promise<MealOption> => {
      const rows = await mealIngredientsCore(h, r.mealId)
      return { key: `recent:${r.mealId}`, source: 'recent', name: r.title, macros: sumMacros(rows), rows, recentMealId: r.mealId, steps: [1] }
    }),
  )
}

/**
 * Saved, then the library, then recents, dropping a later option made of the
 * same items as an earlier one: a saved meal logged yesterday is one
 * suggestion, under the name the user gave it, not two.
 */
export function mergeOptions(saved: MealOption[], fast: MealOption[], recent: MealOption[]): MealOption[] {
  const seen = new Set<string>()
  return [...saved, ...fast, ...recent].filter((o) => {
    const s = signature(o.rows)
    if (seen.has(s)) return false
    seen.add(s)
    return true
  })
}

const LOGGED = `('complete','manual')`
const HISTORY_DAYS = 14
/** Fewer logged days than this says nothing about habits yet. */
const MIN_HISTORY_DAYS = 3
/** A slot is "usual" when it was logged on at least this share of logged days. */
const USUAL_SHARE = 0.4

/** Slots this user usually logs, from the last two weeks before today. Empty when there is too little history. */
export async function usualSlotsCore(h: DbAdapter, today: string): Promise<string[]> {
  const range = [addDays(today, -HISTORY_DAYS), addDays(today, -1)]
  const where = `analysis_status IN ${LOGGED} AND meal_slot IS NOT NULL AND local_date BETWEEN ? AND ?`
  const total = await h.get<{ days: number }>(`SELECT COUNT(DISTINCT local_date) AS days FROM meals WHERE ${where}`, range)
  const days = total?.days ?? 0
  if (days < MIN_HISTORY_DAYS) return []
  const slots = await h.all<{ slot: string; days: number }>(
    `SELECT meal_slot AS slot, COUNT(DISTINCT local_date) AS days FROM meals WHERE ${where} GROUP BY meal_slot`,
    range,
  )
  return slots.filter((s) => s.days >= days * USUAL_SHARE).map((s) => s.slot)
}

/** The latest weigh-in, which scales the per-meal protein ceiling; null before the first one. */
export async function latestWeightKgCore(h: DbAdapter): Promise<number | null> {
  const row = await h.get<{ weight_kg: number }>('SELECT weight_kg FROM weight_entries ORDER BY local_date DESC LIMIT 1')
  return row?.weight_kg ?? null
}

export async function loggedSlotsCore(h: DbAdapter, date: string): Promise<string[]> {
  const rows = await h.all<{ slot: string }>(
    `SELECT DISTINCT meal_slot AS slot FROM meals WHERE analysis_status IN ${LOGGED} AND meal_slot IS NOT NULL AND local_date = ?`,
    [date],
  )
  return rows.map((r) => r.slot)
}

const foodSet = (ids: ReadonlyArray<string | number | null>) => [...new Set(ids.map(String))].sort().join(',')

/**
 * How many times each library meal was logged in the last `days` days, today
 * included. A logged meal counts for the library meal made of the same foods,
 * at any portion and by any route (logged from the library, saved and relogged,
 * "log again"), so nothing has to be recorded at log time and an undo uncounts itself.
 */
export async function fastMealLogCountsCore(
  h: DbAdapter,
  fast: ReadonlyArray<Pick<ResolvedFastMeal, 'id' | 'rows'>>,
  today: string,
  days = 30,
): Promise<Map<string, number>> {
  const items = await h.all<{ meal_id: number; food_id: number | null }>(
    `SELECT li.meal_id, li.matched_food_id AS food_id FROM log_items li JOIN meals m ON m.id = li.meal_id
     WHERE m.analysis_status IN ${LOGGED} AND m.local_date BETWEEN ? AND ?`,
    [addDays(today, -days), today],
  )
  const logged = new Map<number, Array<number | null>>()
  for (const i of items) logged.set(i.meal_id, [...(logged.get(i.meal_id) ?? []), i.food_id])

  // First library meal wins if two are ever made of the same foods.
  const bySet = new Map<string, string>()
  for (const m of fast) {
    const key = foodSet(m.rows.map((r) => r.sourceFoodId))
    if (!bySet.has(key)) bySet.set(key, m.id)
  }
  const counts = new Map<string, number>()
  for (const ids of logged.values()) {
    const id = ids.includes(null) ? undefined : bySet.get(foodSet(ids))
    if (id) counts.set(id, (counts.get(id) ?? 0) + 1)
  }
  return counts
}
