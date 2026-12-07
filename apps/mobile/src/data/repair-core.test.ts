import { beforeEach, describe, expect, it } from 'vitest'
import { migrate, NUTRITION_SCHEMA, USER_SCHEMA_VERSION, type DbAdapter } from '@nutai/db-adapter'
import { openMemoryDb } from '@nutai/db-adapter/node'
import { buildBackupPayload, importBackupPayload } from './backup-core'
import { REPAIR_FLAG, repairFoodSnapshotsOnce } from './repair-core'
import { logSavedMealCore } from './saved-meals-core'

/**
 * The pre-fix Food Search stored snapshots already scaled to the portion.
 * The repair re-derives per-100 g values from the bundled corpus by food id.
 */

const NOW = 1_795_800_000_000
let user: DbAdapter
let corpus: DbAdapter

beforeEach(async () => {
  user = openMemoryDb()
  await migrate(user, NOW)
  corpus = openMemoryDb()
  await corpus.exec(NUTRITION_SCHEMA)
  await corpus.run(
    `INSERT INTO foods (id, source, name, energy_kcal, protein_g, fat_g, carb_g, fiber_g, sugar_g, sodium_mg, license)
     VALUES (1, 'fdc_sr_legacy', 'Chicken breast, grilled', 165, 31, 3.6, 0, NULL, 0, 74, 'CC0')`,
  )
})

type Snap = { kcal: number; p: number; f: number; c: number; fiber?: number | null; sugar?: number | null; na?: number | null }
const PER100: Snap = { kcal: 165, p: 31, f: 3.6, c: 0, fiber: null, sugar: 0, na: 74 }
const scaled = (s: Snap, grams: number): Snap => ({
  kcal: (s.kcal * grams) / 100, p: (s.p * grams) / 100, f: (s.f * grams) / 100, c: (s.c * grams) / 100,
  fiber: null, sugar: 0, na: ((s.na ?? 0) * grams) / 100,
})

async function row(o: { grams: number; snap: Snap; engine?: string | null; source?: string; foodId?: number | null; edited?: boolean }) {
  const meal = await user.run(
    `INSERT INTO meals (logged_at, local_date, portion_eaten_fraction, analysis_status, engine_id, created_at)
     VALUES (?, '2026-11-26', 1.0, 'complete', ?, ?)`,
    [NOW, o.engine ?? null, NOW],
  )
  const res = await user.run(
    `INSERT INTO log_items (meal_id, matched_food_id, matched_food_source, display_name, grams, gram_pathway, portion_source,
                            snap_energy_kcal, snap_protein_g, snap_fat_g, snap_carb_g, snap_fiber_g, snap_sugar_g, snap_sodium_mg,
                            macros_user_edited, logged_at)
     VALUES (?, ?, 'corpus', 'Chicken breast', ?, 'fndds_standard_portion', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [Number(meal.lastInsertRowId), o.foodId === undefined ? 1 : o.foodId, o.grams, o.source ?? 'db_search',
      o.snap.kcal, o.snap.p, o.snap.f, o.snap.c, o.snap.fiber ?? null, o.snap.sugar ?? null, o.snap.na ?? null,
      o.edited ? 1 : 0, NOW],
  )
  return Number(res.lastInsertRowId)
}

const kcalRead = async (id: number) =>
  (await user.get<{ k: number }>('SELECT snap_energy_kcal * grams / 100.0 AS k FROM log_items WHERE id = ?', [id]))!.k
const rowOf = (id: number) => user.get('SELECT * FROM log_items WHERE id = ?', [id])
const repair = () => repairFoodSnapshotsOnce(user, async () => corpus)

describe('repairFoodSnapshotsOnce', () => {
  it('repairs a double-scaled Food Search row to the corpus per-100 g values', async () => {
    const id = await row({ grams: 150, snap: scaled(PER100, 150) })
    expect(await kcalRead(id)).toBeCloseTo(371.25)
    await repair()
    expect(await kcalRead(id)).toBeCloseTo(247.5)
    expect(await rowOf(id)).toMatchObject({ snap_protein_g: 31, snap_fat_g: 3.6, snap_fiber_g: null, snap_sodium_mg: 74 })
  })

  it('repairs a row whose grams were edited after logging to the true per-100 g', async () => {
    // Logged at 150 g (snapshot scaled by 1.5), then edited to 300 g.
    const id = await row({ grams: 300, snap: scaled(PER100, 150) })
    await user.run(`UPDATE log_items SET gram_pathway = 'user_edited' WHERE id = ?`, [id])
    await repair()
    expect(await kcalRead(id)).toBeCloseTo(495)
  })

  it('leaves a correct row, a scan-resolved row, a user-edited-macros row and non-database rows identical', async () => {
    const correct = await row({ grams: 140, snap: PER100 })
    const scan = await row({ grams: 170, snap: PER100, engine: 'gemini' })
    const typed = await row({ grams: 150, snap: scaled(PER100, 150), edited: true })
    const estimate = await row({ grams: 150, snap: scaled(PER100, 150), source: 'vision_model', foodId: null })
    const barcode = await row({ grams: 150, snap: scaled(PER100, 150), source: 'barcode' })
    const quick = await row({ grams: 100, snap: { kcal: 500, p: 30, f: 20, c: 50 }, engine: 'quick-add', source: 'manual', foodId: null })
    const ids = [correct, scan, typed, estimate, barcode, quick]
    const before = await Promise.all(ids.map(rowOf))
    await repair()
    expect(await Promise.all(ids.map(rowOf))).toEqual(before)
  })

  it('leaves a row alone when the corpus values changed non-uniformly (a corpus update, not the bug)', async () => {
    const id = await row({ grams: 150, snap: { kcal: 160, p: 31, f: 3.6, c: 0, sugar: 0, na: 74 } })
    const before = await rowOf(id)
    await repair()
    expect(await rowOf(id)).toEqual(before)
  })

  it("repairs a saved meal's items, so a relog reads correctly", async () => {
    const item = {
      id: 'a', displayName: 'Chicken breast', sourceFoodId: '1', grams: 150, origin: 'db_search',
      gramPathway: 'fndds_standard_portion', bandHalfPct: 0, isEstimate: false, assumptions: [],
      nutrientSnapshot: { kcal: 247.5, protein_g: 46.5, fat_g: 5.4, carbs_g: 0, fiber_g: null, sugar_g: 0, sodium_mg: 111 },
    }
    const typedItem = { ...item, id: 'b', macrosUserEdited: true }
    const saved = await user.run(
      `INSERT INTO saved_meals (name, items_json, use_count, created_at) VALUES ('Lunch', ?, 0, ?)`,
      [JSON.stringify([item, typedItem]), NOW],
    )
    await repair()
    const items = JSON.parse((await user.get<{ j: string }>('SELECT items_json AS j FROM saved_meals'))!.j)
    expect(items[0].nutrientSnapshot).toEqual({ kcal: 165, protein_g: 31, fat_g: 3.6, carbs_g: 0, fiber_g: null, sugar_g: 0, sodium_mg: 74 })
    expect(items[1].nutrientSnapshot.kcal).toBe(247.5)

    const mealId = await logSavedMealCore(user, Number(saved.lastInsertRowId), NOW)
    const relog = await user.get<{ k: number }>(
      'SELECT snap_energy_kcal * grams / 100.0 AS k FROM log_items WHERE meal_id = ? ORDER BY sort_order LIMIT 1', [mealId],
    )
    expect(relog!.k).toBeCloseTo(247.5)
  })

  it('runs once per database, and a second run changes nothing', async () => {
    await row({ grams: 150, snap: scaled(PER100, 150) })
    await repair()
    expect(await user.get(`SELECT value FROM settings WHERE key = ?`, [REPAIR_FLAG])).toBeTruthy()
    const before = await user.all('SELECT * FROM log_items ORDER BY id')
    await user.run(`DELETE FROM settings WHERE key = ?`, [REPAIR_FLAG]) // even forced, it is idempotent
    await repair()
    await repair()
    expect(await user.all('SELECT * FROM log_items ORDER BY id')).toEqual(before)
  })

  it('does not mark the database repaired when the corpus is empty (missing asset)', async () => {
    const id = await row({ grams: 150, snap: scaled(PER100, 150) })
    await corpus.run('DELETE FROM foods')
    await repair()
    expect(await kcalRead(id)).toBeCloseTo(371.25)
    expect(await user.get(`SELECT value FROM settings WHERE key = ?`, [REPAIR_FLAG])).toBeNull()
  })

  it('skips a corrupt saved meal instead of blocking the whole repair', async () => {
    const id = await row({ grams: 150, snap: scaled(PER100, 150) })
    await user.run(`INSERT INTO saved_meals (name, items_json, use_count, created_at) VALUES ('Broken', '{not json', 0, ?)`, [NOW])
    await repair()
    expect(await kcalRead(id)).toBeCloseTo(247.5)
    expect(await user.get('SELECT items_json AS j FROM saved_meals')).toEqual({ j: '{not json' })
    expect(await user.get(`SELECT value FROM settings WHERE key = ?`, [REPAIR_FLAG])).toBeTruthy()
  })

  it('handles more distinct foods than SQLite allows variables in one query', async () => {
    const ids: number[] = []
    for (let food = 2; food < 1102; food++) {
      await corpus.run(
        `INSERT INTO foods (id, source, name, energy_kcal, protein_g, fat_g, carb_g, license) VALUES (?, 'x', 'f', 100, 10, 5, 2, 'CC0')`,
        [food],
      )
      ids.push(await row({ grams: 200, foodId: food, snap: { kcal: 200, p: 20, f: 10, c: 4 } }))
    }
    // A corpus that enforces a small variable limit, as an older SQLite build would.
    const limited = {
      ...corpus,
      get: corpus.get.bind(corpus),
      all: (sql: string, params: unknown[] = []) => {
        if (params.length > 500) throw new Error('too many SQL variables')
        return corpus.all(sql, params as never)
      },
    } as DbAdapter
    await repairFoodSnapshotsOnce(user, async () => limited)
    expect(await kcalRead(ids[0]!)).toBeCloseTo(200)
    expect(await kcalRead(ids[ids.length - 1]!)).toBeCloseTo(200)
    expect(await user.get(`SELECT value FROM settings WHERE key = ?`, [REPAIR_FLAG])).toBeTruthy()
  })

  it('repairs an old backup after import', async () => {
    await row({ grams: 150, snap: scaled(PER100, 150) })
    // A restore needs a profile and goals; import refuses a backup without them.
    await user.run(`INSERT INTO user_profile (id, sex, birth_year, height_cm, units, created_at) VALUES (1,'male',2003,180,'metric',?)`, [NOW])
    await user.run(
      `INSERT INTO goals (effective_from, goal_type, rate_lb_per_week, target_kcal, target_raw_kcal, floor_applied, protein_g, fat_g, carbs_g, bmr, tdee, adaptive)
       VALUES (?, 'gain', 0.5, 3000, 3000, 0, 150, 90, 400, 1800, 2800, 1)`,
      [NOW],
    )
    const payload = await buildBackupPayload(user, { schemaVersion: 2, appVersion: '0.1.0', now: NOW })
    const dst = openMemoryDb()
    await migrate(dst, NOW)
    await repairFoodSnapshotsOnce(dst, async () => corpus) // fresh install: flag set, nothing to do
    expect((await importBackupPayload(dst, payload, USER_SCHEMA_VERSION)).ok).toBe(true)
    await repairFoodSnapshotsOnce(dst, async () => corpus)
    expect((await dst.get<{ k: number }>('SELECT snap_energy_kcal * grams / 100.0 AS k FROM log_items'))!.k).toBeCloseTo(247.5)
  })
})
