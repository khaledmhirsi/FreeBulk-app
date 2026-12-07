import { beforeEach, describe, expect, it } from 'vitest'
import { migrate, type DbAdapter } from '@nutai/db-adapter'
import { openMemoryDb } from '@nutai/db-adapter/node'
import {
  forgetUserFoodCore,
  saveUserFoodCore,
  searchUserFoodsCore,
  type OnlineFood,
} from './user-foods-core'

let db: DbAdapter
const NOW = 1_754_100_000_000

beforeEach(async () => {
  db = openMemoryDb()
  await db.exec('PRAGMA foreign_keys = ON;')
  await migrate(db, NOW)
})

function food(over: Partial<OnlineFood> = {}): OnlineFood {
  return {
    key: 'web:1',
    name: 'Chicken Shawarma Wrap',
    brand: 'Shaw Bros',
    per100: { kcal: 200, protein_g: 12, fat_g: 8, carbs_g: 20, fiber_g: 2, sugar_g: null, sodium_mg: 400 },
    servingG: 250,
    servingDesc: null,
    source: 'web',
    sourceUrl: 'https://example.test/wrap',
    barcode: null,
    weightEstimated: false,
    ...over,
  }
}

describe('saved foods', () => {
  it('saving the same food twice keeps one row and refreshes it', async () => {
    await saveUserFoodCore(db, food(), NOW)
    const id2 = await saveUserFoodCore(db, food({ per100: { kcal: 210, protein_g: 15, fat_g: 8, carbs_g: 20 } }), NOW + 5)
    const rows = await db.all<{ id: number; fetched_at: number; protein_g: number }>('SELECT id, fetched_at, protein_g FROM user_foods')
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ id: id2, fetched_at: NOW + 5, protein_g: 15 })
  })

  it('finds a saved food by every word, any case, name or brand', async () => {
    await saveUserFoodCore(db, food(), NOW)
    expect((await searchUserFoodsCore(db, 'CHICKEN shaw')).map((f) => f.name)).toEqual(['Chicken Shawarma Wrap'])
    expect(await searchUserFoodsCore(db, 'beef shaw')).toEqual([])
    const [hit] = await searchUserFoodsCore(db, 'chicken')
    expect(hit).toMatchObject({
      brand: 'Shaw Bros', servingG: 250, source: 'web', sourceUrl: 'https://example.test/wrap',
      servingDesc: null, weightEstimated: false,
      per100: { kcal: 200, protein_g: 12, fat_g: 8, carbs_g: 20, fiber_g: 2, sugar_g: null, sodium_mg: 400 },
    })
    expect(hit!.key).toMatch(/^saved:\d+$/)
  })

  it('returns newest first and honours the limit', async () => {
    for (let i = 0; i < 7; i++) await saveUserFoodCore(db, food({ name: `Rice ${i}` }), NOW + i)
    const r = await searchUserFoodsCore(db, 'rice')
    expect(r).toHaveLength(5)
    expect(r[0]!.name).toBe('Rice 6')
    expect(await searchUserFoodsCore(db, 'rice', 2)).toHaveLength(2)
  })

  it('treats % and _ in the query as text', async () => {
    await saveUserFoodCore(db, food(), NOW)
    await saveUserFoodCore(db, food({ name: '100% Whey', brand: null, sourceUrl: 'https://example.test/whey' }), NOW)
    expect((await searchUserFoodsCore(db, '100%')).map((f) => f.name)).toEqual(['100% Whey'])
    expect(await searchUserFoodsCore(db, 'ch_cken')).toEqual([])
  })

  it('a query under 2 characters returns nothing', async () => {
    await saveUserFoodCore(db, food(), NOW)
    expect(await searchUserFoodsCore(db, ' c ')).toEqual([])
  })

  it('forgetting a food leaves log_items untouched', async () => {
    const id = await saveUserFoodCore(db, food(), NOW)
    const meal = await db.run(
      "INSERT INTO meals (logged_at, local_date, analysis_status, created_at) VALUES (?, '2026-11-26', 'complete', ?)",
      [NOW, NOW],
    )
    await db.run(
      `INSERT INTO log_items (meal_id, matched_food_source, display_name, grams, gram_pathway, portion_source, snap_energy_kcal, logged_at)
       VALUES (?, 'user', 'Chicken Shawarma Wrap', 250, 'user_entered', 'db_search', 500, ?)`,
      [Number(meal.lastInsertRowId), NOW],
    )
    await forgetUserFoodCore(db, id)
    expect(await db.all('SELECT * FROM user_foods')).toEqual([])
    expect(await db.all('SELECT * FROM log_items')).toHaveLength(1)
  })
})
