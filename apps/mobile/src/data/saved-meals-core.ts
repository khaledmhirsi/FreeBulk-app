import type { DbAdapter } from '@nutai/db-adapter'
import type { IngredientRow } from '@nutai/core-schema'
import { needsAmount, needsPick } from '../scan/describe-core'
import { localDate, stampSlot } from './date-utils'

export interface SavedMealRecord {
  id: number
  name: string
  itemsJson: string
  useCount: number
  lastUsedAt: number | null
  createdAt: number
}

/** Thrown instead of saving: these rows have no food, or no amount, behind them yet. */
export class UnmatchedRowsError extends Error {
  constructor(readonly names: string[]) {
    super(`Not ready to save: ${names.join(', ')}`)
  }
}

/** Thrown by logSavedMealCore when the saved meal is gone (deleted since the list was drawn). Nothing is written. */
export class SavedMealNotFoundError extends Error {
  constructor(readonly savedMealId: number) {
    super(`Saved meal ${savedMealId} not found`)
  }
}

/**
 * A row from an offline description that nobody matched to a food: a name and
 * a weight, with no database row and no nutrition. Saved, it would relog as
 * "200 g chicken breast, 0 kcal" with nothing marking it as unknown.
 */
function isUnmatched(row: IngredientRow): boolean {
  const n = row.nutrientSnapshot
  // Or matched but still at 0 g ("a handful of almonds"): it would relog as nothing.
  return needsAmount(row) || (needsPick(row) && n.kcal === 0 && n.protein_g === 0 && n.fat_g === 0 && n.carbs_g === 0)
}

/**
 * The rows as they were eaten. Review totals are the rows times "how much did you eat";
 * a template is always relogged whole, so the fraction goes into the grams when it is saved
 * (the same rule `mealIngredientsCore` applies to a logged meal).
 */
export function ingredientsAsEaten(ingredients: IngredientRow[], fraction: number): IngredientRow[] {
  return fraction === 1 ? ingredients : ingredients.map((r) => ({ ...r, grams: r.grams * fraction }))
}

/**
 * Save a reviewed meal's ingredients as a reusable meal template.
 * Refuses the whole meal (UnmatchedRowsError) while any row is unmatched or has no amount.
 */
export async function saveMealTemplateCore(
  h: DbAdapter,
  name: string,
  ingredients: IngredientRow[],
  now = Date.now(),
): Promise<number> {
  const unmatched = ingredients.filter(isUnmatched)
  if (unmatched.length > 0) throw new UnmatchedRowsError(unmatched.map((r) => r.displayName))
  const cleanName = name.trim() || 'Saved Meal'
  const res = await h.run(
    `INSERT INTO saved_meals (name, items_json, use_count, last_used_at, created_at)
     VALUES (?, ?, 0, NULL, ?)`,
    [cleanName, JSON.stringify(ingredients), now],
  )
  return Number(res.lastInsertRowId)
}

/**
 * Relog a saved meal template.
 *
 * One transaction: inserts a meal row with analysis_status 'complete', copies all
 * ingredient snapshots into log_items, increments use_count, and updates last_used_at.
 * Zero network requests, zero clarifying questions.
 */
export async function logSavedMealCore(
  h: DbAdapter,
  savedMealId: number,
  now = Date.now(),
  slot: string | null = null,
): Promise<number> {
  const row = await h.get<{
    id: number
    name: string
    items_json: string
    use_count: number
  }>('SELECT id, name, items_json, use_count FROM saved_meals WHERE id = ?', [savedMealId])

  if (!row) {
    throw new SavedMealNotFoundError(savedMealId)
  }

  const ingredients: IngredientRow[] = JSON.parse(row.items_json)
  const date = localDate(now)
  const stamp = stampSlot(now, slot)

  return h.transaction(async (tx) => {
    const mealRes = await tx.run(
      `INSERT INTO meals (logged_at, local_date, meal_slot, slot_chosen, photo_uri, portion_eaten_fraction,
                          analysis_status, retry_count, next_retry_at, engine_id, prompt_version,
                          schema_version, clamp_flags_json, created_at)
       VALUES (?, ?, ?, ?, NULL, 1.0, 'complete', 0, NULL, 'saved-meal', NULL, NULL, '[]', ?)`,
      // created_at is when the row is made; `now` can be a past day viewed on Summary.
      [now, date, stamp.meal_slot, stamp.slot_chosen, Date.now()],
    )
    const mealId = Number(mealRes.lastInsertRowId)

    let sort = 0
    for (const item of ingredients) {
      const foodId = item.sourceFoodId == null ? null : Number(item.sourceFoodId)
      await tx.run(
        `INSERT INTO log_items (meal_id, matched_food_id, matched_food_source, raw_model_label,
                                display_name, grams, gram_pathway, portion_source,
                                snap_energy_kcal, snap_protein_g, snap_fat_g, snap_carb_g,
                                snap_fiber_g, snap_sugar_g, snap_sodium_mg,
                                is_estimate, macros_user_edited, band_half_pct,
                                assumptions_json, sort_order, logged_at)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
        [
          mealId,
          Number.isFinite(foodId as number) ? foodId : null,
          item.origin === 'web_lookup' ? 'web' : item.sourceFoodId != null ? 'corpus' : 'estimate',
          item.sourceUrl ?? null,
          item.displayName,
          item.grams,
          item.gramPathway,
          item.origin,
          item.nutrientSnapshot.kcal,
          item.nutrientSnapshot.protein_g,
          item.nutrientSnapshot.fat_g,
          item.nutrientSnapshot.carbs_g,
          item.nutrientSnapshot.fiber_g ?? null,
          item.nutrientSnapshot.sugar_g ?? null,
          item.nutrientSnapshot.sodium_mg ?? null,
          item.isEstimate ? 1 : 0,
          item.macrosUserEdited ? 1 : 0,
          item.bandHalfPct,
          JSON.stringify(item.assumptions ?? []),
          sort++,
          now,
        ],
      )
    }

    await tx.run(
      `UPDATE saved_meals
       SET use_count = use_count + 1, last_used_at = ?
       WHERE id = ?`,
      [now, savedMealId],
    )

    return mealId
  })
}

/** Undo of a log: the meal it wrote is deleted separately; this takes back the use it counted. */
export async function uncountSavedMealUseCore(h: DbAdapter, savedMealId: number): Promise<void> {
  await h.run('UPDATE saved_meals SET use_count = MAX(use_count - 1, 0) WHERE id = ?', [savedMealId])
}

/**
 * Delete a saved meal template.
 */
export async function deleteSavedMealCore(h: DbAdapter, savedMealId: number): Promise<void> {
  await h.run('DELETE FROM saved_meals WHERE id = ?', [savedMealId])
}

/**
 * Undo for a delete: put the same row back, with its id, use count and dates,
 * so a restored Saved Meal is indistinguishable from one never deleted. A meal
 * saved since the delete may have taken the id: then this one gets a new id
 * (as `restoreMealCore` does) instead of being dropped. Running it twice adds nothing.
 */
export async function restoreSavedMealCore(h: DbAdapter, meal: SavedMealRecord): Promise<void> {
  if (await h.get('SELECT 1 AS x FROM saved_meals WHERE name = ? AND created_at = ?', [meal.name, meal.createdAt])) return
  const taken = await h.get('SELECT 1 AS x FROM saved_meals WHERE id = ?', [meal.id])
  await h.run(
    `INSERT INTO saved_meals (id, name, items_json, use_count, last_used_at, created_at)
     VALUES (?, ?, ?, ?, ?, ?)`,
    [taken ? null : meal.id, meal.name, meal.itemsJson, meal.useCount, meal.lastUsedAt, meal.createdAt],
  )
}

/**
 * List all saved meals sorted by frequency of use and recency.
 */
export async function listSavedMealsCore(h: DbAdapter): Promise<SavedMealRecord[]> {
  const rows = await h.all<{
    id: number
    name: string
    items_json: string
    use_count: number
    last_used_at: number | null
    created_at: number
  }>('SELECT id, name, items_json, use_count, last_used_at, created_at FROM saved_meals ORDER BY use_count DESC, last_used_at DESC')

  return rows.map((r) => ({
    id: r.id,
    name: r.name,
    itemsJson: r.items_json,
    useCount: r.use_count,
    lastUsedAt: r.last_used_at,
    createdAt: r.created_at,
  }))
}
