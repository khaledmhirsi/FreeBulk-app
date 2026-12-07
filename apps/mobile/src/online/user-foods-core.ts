import type { NutrientRow100g } from '@nutai/core-schema'
import type { DbAdapter } from '@nutai/db-adapter'

export interface OnlineFood {
  key: string // 'off:<code>' | 'web:<n>' | 'saved:<id>'
  name: string
  brand: string | null
  per100: NutrientRow100g
  servingG: number // default amount, 1..2000
  servingDesc: string | null
  source: 'off' | 'web'
  sourceUrl: string
  barcode: string | null
  weightEstimated: boolean
}

interface Row {
  id: number
  name: string
  brand: string | null
  barcode: string | null
  serving_size_g: number | null
  energy_kcal: number | null
  protein_g: number | null
  fat_g: number | null
  carb_g: number | null
  fiber_g: number | null
  sugar_g: number | null
  sodium_mg: number | null
  source: string | null
  source_url: string | null
}

/** Upsert on (source_url, name); returns the row id. servingDesc and weightEstimated have no column and are not stored. */
export async function saveUserFoodCore(h: DbAdapter, f: OnlineFood, now: number): Promise<number> {
  const p = f.per100
  await h.run(
    `INSERT INTO user_foods (name, brand, barcode, basis, serving_size_g, energy_kcal, protein_g, fat_g, carb_g,
                             fiber_g, sugar_g, sodium_mg, source, source_url, fetched_at, created_at)
     VALUES (?, ?, ?, 'per_100g', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(source_url, name) DO UPDATE SET
       brand = excluded.brand, barcode = excluded.barcode, serving_size_g = excluded.serving_size_g,
       energy_kcal = excluded.energy_kcal, protein_g = excluded.protein_g, fat_g = excluded.fat_g,
       carb_g = excluded.carb_g, fiber_g = excluded.fiber_g, sugar_g = excluded.sugar_g,
       sodium_mg = excluded.sodium_mg, source = excluded.source, fetched_at = excluded.fetched_at`,
    [f.name, f.brand, f.barcode, f.servingG, p.kcal, p.protein_g, p.fat_g, p.carbs_g,
     p.fiber_g ?? null, p.sugar_g ?? null, p.sodium_mg ?? null, f.source, f.sourceUrl, now, now],
  )
  const row = await h.get<{ id: number }>('SELECT id FROM user_foods WHERE source_url = ? AND name = ?', [f.sourceUrl, f.name])
  return row!.id
}

/** Every whitespace-separated word must appear in name or brand. Under 2 characters returns nothing. */
export async function searchUserFoodsCore(h: DbAdapter, query: string, limit = 5): Promise<OnlineFood[]> {
  const q = query.trim()
  if (q.length < 2) return []
  const words = q.toLowerCase().split(/\s+/)
  const where = words.map(() => `lower(name || ' ' || coalesce(brand, '')) LIKE ? ESCAPE '\\'`).join(' AND ')
  const rows = await h.all<Row>(
    `SELECT * FROM user_foods WHERE source_url IS NOT NULL AND ${where} ORDER BY fetched_at DESC, id DESC LIMIT ?`,
    [...words.map((w) => `%${w.replace(/[\\%_]/g, '\\$&')}%`), limit],
  )
  return rows.map((r) => ({
    key: `saved:${r.id}`,
    name: r.name,
    brand: r.brand,
    per100: {
      kcal: r.energy_kcal ?? 0,
      protein_g: r.protein_g ?? 0,
      fat_g: r.fat_g ?? 0,
      carbs_g: r.carb_g ?? 0,
      fiber_g: r.fiber_g,
      sugar_g: r.sugar_g,
      sodium_mg: r.sodium_mg,
    },
    servingG: r.serving_size_g ?? 100,
    servingDesc: null,
    source: r.source === 'off' ? 'off' : 'web',
    sourceUrl: r.source_url ?? '',
    barcode: r.barcode,
    weightEstimated: false,
  }))
}

export async function forgetUserFoodCore(h: DbAdapter, id: number): Promise<void> {
  await h.run('DELETE FROM user_foods WHERE id = ?', [id])
}
