import type { DbAdapter } from '@nutai/db-adapter'
import type { IngredientRow, NutrientRow100g } from '@nutai/core-schema'

/**
 * One-time repair of food-database snapshots (pure, tested under Node).
 *
 * Before 2026-11-27 Food Search stored the snapshot already scaled to the
 * portion (per-100 g x grams / 100); readers scale by grams / 100 again. "Save
 * as Meal" copied those rows into `saved_meals.items_json`, so relogs kept the
 * bug alive. Arithmetic on the row cannot undo it once grams were edited, so
 * the truth is re-read from the bundled corpus by food id.
 *
 * Scope: food-database matches (`db_search` with a food id) the user did not
 * type macros for, across every meal, plus the same rows inside saved meals.
 * A row is rewritten only when every macro the corpus reports differs from it
 * by ONE common factor: that is the portion-scaling bug. A non-uniform
 * difference is a corpus update, and historical logs must not follow those.
 */

export const REPAIR_FLAG = 'repair.foodSnapshot.v1'

interface CorpusFood {
  id: number
  energy_kcal: number | null
  protein_g: number | null
  fat_g: number | null
  carb_g: number | null
  fiber_g: number | null
  sugar_g: number | null
  sodium_mg: number | null
}

/** The per-100 g snapshot every logging path writes for a corpus food. */
function per100(f: CorpusFood): NutrientRow100g {
  return {
    kcal: f.energy_kcal ?? 0,
    protein_g: f.protein_g ?? 0,
    fat_g: f.fat_g ?? 0,
    carbs_g: f.carb_g ?? 0,
    fiber_g: f.fiber_g,
    sugar_g: f.sugar_g,
    sodium_mg: f.sodium_mg,
  }
}

const close = (a: number, b: number) => Math.abs(a - b) <= 0.01 + 0.005 * Math.abs(b)

/** True when `stored` is the corpus row times one factor other than 1. */
export function isPortionScaled(stored: NutrientRow100g, truth: NutrientRow100g): boolean {
  const pairs = (['kcal', 'protein_g', 'fat_g', 'carbs_g'] as const).map((k) => [stored[k] ?? 0, truth[k]] as const)
  const ref = pairs.find(([, t]) => t > 0)
  if (!ref) return false
  const factor = ref[0] / ref[1]
  if (!(factor > 0) || close(factor, 1)) return false
  return pairs.every(([s, t]) => close(s, t * factor))
}

/**
 * Run the repair unless this database already has. `corpus` is opened only if
 * there is something to check. An empty corpus (asset missing) repairs nothing
 * and leaves the flag unset, so the next launch tries again.
 */
export async function repairFoodSnapshotsOnce(h: DbAdapter, corpus: () => Promise<DbAdapter>): Promise<void> {
  if (await h.get('SELECT 1 FROM settings WHERE key = ?', [REPAIR_FLAG])) return

  const rows = await h.all<{
    id: number
    food: number
    kcal: number | null
    p: number | null
    f: number | null
    c: number | null
  }>(
    `SELECT id, matched_food_id AS food, snap_energy_kcal AS kcal, snap_protein_g AS p, snap_fat_g AS f, snap_carb_g AS c
       FROM log_items
      WHERE portion_source = 'db_search' AND matched_food_source = 'corpus'
        AND matched_food_id IS NOT NULL AND macros_user_edited = 0`,
  )
  const saved = await h.all<{ id: number; items_json: string }>('SELECT id, items_json FROM saved_meals')
  // One corrupt saved meal must not block the rest: it is skipped and left untouched.
  const savedItems = saved.flatMap((s) => {
    try {
      const items: unknown = JSON.parse(s.items_json)
      return Array.isArray(items) ? [{ id: s.id, items: items as IngredientRow[] }] : []
    } catch {
      return []
    }
  })
  const candidate = (i: IngredientRow) => i.origin === 'db_search' && i.sourceFoodId != null && !i.macrosUserEdited

  const ids = new Set<number>(rows.map((r) => r.food))
  for (const s of savedItems) for (const i of s.items) if (candidate(i)) ids.add(Number(i.sourceFoodId))
  ids.delete(NaN)

  if (ids.size > 0) {
    const c = await corpus()
    const count = await c.get<{ n: number }>('SELECT COUNT(*) AS n FROM foods')
    if (!count?.n) return
    const list = [...ids]
    const foods = new Map<number, NutrientRow100g>()
    // Chunked: one placeholder per id would pass SQLite's variable limit on a big diary.
    for (let i = 0; i < list.length; i += 500) {
      const chunk = list.slice(i, i + 500)
      const found = await c.all<CorpusFood>(
        `SELECT id, energy_kcal, protein_g, fat_g, carb_g, fiber_g, sugar_g, sodium_mg FROM foods WHERE id IN (${chunk.map(() => '?').join(',')})`,
        chunk,
      )
      for (const f of found) foods.set(f.id, per100(f))
    }

    await h.transaction(async (tx) => {
      for (const r of rows) {
        const truth = foods.get(r.food)
        const stored = { kcal: r.kcal ?? 0, protein_g: r.p ?? 0, fat_g: r.f ?? 0, carbs_g: r.c ?? 0 } as NutrientRow100g
        if (!truth || !isPortionScaled(stored, truth)) continue
        await tx.run(
          `UPDATE log_items SET snap_energy_kcal = ?, snap_protein_g = ?, snap_fat_g = ?, snap_carb_g = ?,
                                snap_fiber_g = ?, snap_sugar_g = ?, snap_sodium_mg = ? WHERE id = ?`,
          [truth.kcal, truth.protein_g, truth.fat_g, truth.carbs_g, truth.fiber_g ?? null, truth.sugar_g ?? null, truth.sodium_mg ?? null, r.id],
        )
      }
      for (const s of savedItems) {
        let changed = false
        const items = s.items.map((i) => {
          const truth = candidate(i) ? foods.get(Number(i.sourceFoodId)) : undefined
          if (!truth || !isPortionScaled(i.nutrientSnapshot, truth)) return i
          changed = true
          return { ...i, nutrientSnapshot: truth }
        })
        if (changed) await tx.run('UPDATE saved_meals SET items_json = ? WHERE id = ?', [JSON.stringify(items), s.id])
      }
    })
  }
  await h.run('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)', [REPAIR_FLAG, 'done'])
}
