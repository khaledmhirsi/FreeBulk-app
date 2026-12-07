import type { DbAdapter } from '@nutai/db-adapter'
import type { NutrientRow100g } from '@nutai/core-schema'
import { localDate, stampSlot } from './date-utils'
import { emitLogChanged } from './events'

/**
 * A food picked directly off the Food Database search screen — no photo, no
 * model call. `nutrientSnapshot` is the resolved row's real per-100 g values;
 * `logManualFood` copies them in UNSCALED next to `grams`, exactly like every
 * other logging path (totals are always snapshot × grams / 100), so a later
 * corpus rebuild can never move a historical log's numbers and editing grams
 * afterwards is plain arithmetic.
 *
 * This takes its `DbAdapter` as a parameter rather than reaching for repo.ts's
 * cached app singleton — same shape as `backup-core.ts` — specifically so it
 * is testable under plain Node against `@nutai/db-adapter/node`'s
 * `openMemoryDb()`. The singleton's `db()` calls `openUserDb()` in
 * `apps/mobile/src/db/expo-adapter.ts`, which imports `expo-sqlite`; that
 * import throws under Node, so any function that hard-codes it can only ever
 * be exercised inside a running app, never in this test suite.
 */
export interface ManualFoodSelection {
  foodId: number
  displayName: string
  grams: number
  /** The default portion's name ("1 can", "1 large"), when the corpus has one. */
  servingDescription?: string | null
  nutrientSnapshot: NutrientRow100g
}

export async function logManualFood(h: DbAdapter, selection: ManualFoodSelection, now: number, slot: string | null = null): Promise<number> {
  const date = localDate(now)
  const stamp = stampSlot(now, slot)
  const n = selection.nutrientSnapshot

  const mealId = await h.transaction(async (tx) => {
    const meal = await tx.run(
      `INSERT INTO meals (logged_at, local_date, meal_slot, slot_chosen, portion_eaten_fraction, analysis_status, created_at)
       VALUES (?,?,?,?,1.0,'complete',?)`,
      // created_at is when the row is made; `now` can be a past day viewed on Summary.
      [now, date, stamp.meal_slot, stamp.slot_chosen, Date.now()],
    )
    const mealId = Number(meal.lastInsertRowId)

    await tx.run(
      `INSERT INTO log_items (meal_id, matched_food_id, matched_food_source, display_name, grams,
                              gram_pathway, portion_source, snap_energy_kcal, snap_protein_g, snap_fat_g,
                              snap_carb_g, snap_fiber_g, snap_sugar_g, snap_sodium_mg,
                              is_estimate, macros_user_edited, sort_order, logged_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,0,0,0,?)`,
      [
        mealId,
        selection.foodId,
        'corpus',
        selection.displayName,
        selection.grams,
        'fndds_standard_portion',
        'db_search',
        n.kcal,
        n.protein_g,
        n.fat_g,
        n.carbs_g,
        n.fiber_g ?? null,
        n.sugar_g ?? null,
        n.sodium_mg ?? null,
        now,
      ],
    )

    return mealId
  })
  emitLogChanged('meal')
  return mealId
}
