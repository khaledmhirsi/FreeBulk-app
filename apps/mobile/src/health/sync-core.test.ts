import { beforeEach, describe, expect, it } from 'vitest'
import { migrate, type DbAdapter } from '@nutai/db-adapter'
import { openMemoryDb } from '@nutai/db-adapter/node'
import {
  HEALTH_RETRY_DAYS,
  loadWrittenCore,
  mealSyncIdentifier,
  mealsForHealthCore,
  mealsToWrite,
  nextSyncVersion,
  planHealthSync,
  REMOVED,
  saveWrittenCore,
  healthWeightOffer,
  workoutLabel,
  writtenSampleIds,
} from './sync-core'
import { addDays } from '../data/today-core'

let db: DbAdapter
const DATE = '2026-10-16'
const T = new Date(2026, 9, 16, 12).getTime()

beforeEach(async () => {
  db = openMemoryDb()
  await db.exec('PRAGMA foreign_keys = ON;')
  await migrate(db, T)
})

async function meal(items: Array<[string, number]>, status = 'complete', fraction = 1) {
  const m = await db.run(
    `INSERT INTO meals (logged_at, local_date, meal_slot, portion_eaten_fraction, analysis_status, created_at) VALUES (?,?,?,?,?,?)`,
    [T, DATE, 'lunch', fraction, status, T],
  )
  for (const [name, grams] of items) {
    await db.run(
      `INSERT INTO log_items (meal_id, matched_food_source, display_name, grams, gram_pathway, portion_source,
                              snap_energy_kcal, snap_protein_g, snap_fat_g, snap_carb_g, logged_at)
       VALUES (?, 'corpus', ?, ?, 'x', 'x', 200, 20, 10, 5, ?)`,
      [Number(m.lastInsertRowId), name, grams, T],
    )
  }
  return String(m.lastInsertRowId)
}

describe('mealsForHealthCore', () => {
  it('writes one correlation per logged meal, scaled by portion eaten, skipping pending scans', async () => {
    await meal([['Rice', 150], ['Chicken', 100]], 'complete', 0.5)
    await meal([['Mystery', 100]], 'analyzing')
    const meals = await mealsForHealthCore(db, DATE)
    expect(meals).toHaveLength(1)
    expect(meals[0]).toMatchObject({ kcal: 250, proteinG: 25, fatG: 12.5, carbsG: 6.3, name: 'Rice, Chicken' })
  })

  it('leaves a macro the user left blank unknown (null), never 0 g', async () => {
    const m = await db.run(
      `INSERT INTO meals (logged_at, local_date, meal_slot, portion_eaten_fraction, analysis_status, created_at) VALUES (?,?,?,1,'complete',?)`,
      [T, DATE, 'lunch', T],
    )
    await db.run(
      `INSERT INTO log_items (meal_id, matched_food_source, display_name, grams, gram_pathway, portion_source,
                              snap_energy_kcal, snap_protein_g, snap_fat_g, snap_carb_g, logged_at)
       VALUES (?, 'estimate', 'Quick Add', 100, 'user_edited', 'manual_custom', 500, 30, NULL, NULL, ?)`,
      [Number(m.lastInsertRowId), T],
    )
    expect((await mealsForHealthCore(db, DATE))[0]).toMatchObject({ kcal: 500, proteinG: 30, carbsG: null, fatG: null })
  })

  it('shortens long names', async () => {
    await meal([['A', 10], ['B', 10], ['C', 10], ['D', 10], ['E', 10]])
    expect((await mealsForHealthCore(db, DATE))[0]!.name).toBe('A, B, C +2')
  })

  it('keeps an item name that itself contains a comma whole', async () => {
    await meal([['Rice, white', 100], ['Chicken', 100]])
    expect((await mealsForHealthCore(db, DATE))[0]!.name).toBe('Rice, white, Chicken')
  })
})

describe('sync version and identifier', () => {
  it('never hands out the same version twice, even within one millisecond', () => {
    const first = nextSyncVersion(T, 0)
    const second = nextSyncVersion(T, first)
    expect(second).toBeGreaterThan(first)
    // Two edits 400 ms apart: whole seconds gave both the same version and Health kept the first.
    expect(nextSyncVersion(T + 400, first)).toBeGreaterThan(first)
    // Samples written by the old seconds-based version are still replaced.
    expect(first).toBeGreaterThan(Math.floor(T / 1000))
  })

  it('pins the identifier already in users’ Health stores', () => {
    expect(mealSyncIdentifier('42')).toBe('freebulk:meal:42')
  })
})

describe('retrying recent days', () => {
  it('picks up a meal that never reached Health on a later day’s sync, within the window only', async () => {
    const id = await meal([['Oats', 100]])
    // Logged at 23:59, synced after midnight; or the first write failed and nothing was logged since.
    for (const later of [1, HEALTH_RETRY_DAYS]) {
      const plan = planHealthSync(await mealsForHealthCore(db, addDays(DATE, later)), {})
      expect(plan.write.map((m) => m.id)).toEqual([id])
    }
    expect(await mealsForHealthCore(db, addDays(DATE, HEALTH_RETRY_DAYS + 1))).toEqual([])
    // Once recorded as written it is not written again.
    const written = { [id]: (await mealsForHealthCore(db, DATE))[0]!.fingerprint }
    expect(planHealthSync(await mealsForHealthCore(db, addDays(DATE, 1), [id]), written)).toEqual({ write: [], remove: [] })
  })
})

describe('written-set bookkeeping', () => {
  it('re-writes only meals whose numbers changed', async () => {
    const id = await meal([['Oats', 100]])
    const [m] = await mealsForHealthCore(db, DATE)
    expect(mealsToWrite([m!], {})).toHaveLength(1)
    await saveWrittenCore(db, { [id]: m!.fingerprint })
    const written = await loadWrittenCore(db)
    expect(mealsToWrite([m!], written)).toHaveLength(0)

    await db.run('UPDATE meals SET portion_eaten_fraction = 0.5 WHERE id = ?', [Number(id)])
    const [changed] = await mealsForHealthCore(db, DATE)
    expect(mealsToWrite([changed!], written)).toHaveLength(1)
  })

  it('survives a corrupted row', async () => {
    await db.run(`INSERT INTO settings (key, value) VALUES ('health.writtenMeals', '{not json')`)
    expect(await loadWrittenCore(db)).toEqual({})
  })
})

describe('planHealthSync — edits and deletes on any day', () => {
  const OTHER_DAY = '2026-11-20' // outside the retry window, so only the written ids reach these meals
  const plan = async (written: Record<string, string>) =>
    planHealthSync(await mealsForHealthCore(db, OTHER_DAY, Object.keys(written)), written)

  it('rewrites a meal edited on a past day, even though the sync runs for another day', async () => {
    const id = await meal([['Oats', 100]])
    const written = { [id]: (await mealsForHealthCore(db, DATE))[0]!.fingerprint }
    expect(await plan(written)).toEqual({ write: [], remove: [] })

    await db.run('UPDATE log_items SET grams = 250 WHERE meal_id = ?', [Number(id)])
    const next = await plan(written)
    expect(next.remove).toEqual([])
    expect(next.write.map((m) => [m.id, m.kcal])).toEqual([[id, 500]])
  })

  it('removes the sample of a deleted meal once, and writes it again if the delete is undone', async () => {
    const kept = await meal([['Rice', 100]])
    const gone = await meal([['Chicken', 100]])
    const fingerprints = Object.fromEntries((await mealsForHealthCore(db, DATE)).map((m) => [m.id, m.fingerprint]))
    const row = await db.get('SELECT * FROM meals WHERE id = ?', [Number(gone)])
    const items = await db.all('SELECT * FROM log_items WHERE meal_id = ?', [Number(gone)])

    await db.run('DELETE FROM meals WHERE id = ?', [Number(gone)])
    expect(await plan(fingerprints)).toEqual({ write: [], remove: [gone] })

    // What sync.ts records after the delete succeeds: nothing more to remove.
    const afterRemove = { ...fingerprints, [gone]: REMOVED }
    expect(await plan(afterRemove)).toEqual({ write: [], remove: [] })

    // Undo restores the same id; the tombstone is what gets it looked up and written again.
    for (const [table, rows] of [['meals', [row!]], ['log_items', items]] as const) {
      for (const r of rows) {
        const cols = Object.keys(r)
        await db.run(`INSERT INTO ${table} (${cols.join(',')}) VALUES (${cols.map(() => '?').join(',')})`, cols.map((c) => r[c] ?? null))
      }
    }
    const restored = await plan(afterRemove)
    expect(restored.remove).toEqual([])
    expect(restored.write.map((m) => m.id)).toEqual([gone])
    expect(kept).not.toBe(gone)
  })

  it('treats a meal whose last item was removed as deleted', async () => {
    const id = await meal([['Oats', 100]])
    const written = { [id]: (await mealsForHealthCore(db, DATE))[0]!.fingerprint }
    await db.run('DELETE FROM log_items WHERE meal_id = ?', [Number(id)])
    expect((await plan(written)).remove).toEqual([id])
  })

  it('ignores ids that are not integers instead of putting them in the query', async () => {
    await meal([['Oats', 100]])
    expect(await mealsForHealthCore(db, OTHER_DAY, ['1; DROP TABLE meals', 'abc'])).toEqual([])
    expect(await mealsForHealthCore(db, DATE)).toHaveLength(1)
  })
})

describe('workoutLabel', () => {
  it('turns a HealthKit activity key into plain words', () => {
    expect(workoutLabel('traditionalStrengthTraining')).toBe('Strength Training')
    expect(workoutLabel('functionalStrengthTraining')).toBe('Functional Strength Training')
    expect(workoutLabel('running')).toBe('Running')
    expect(workoutLabel('highIntensityIntervalTraining')).toBe('High Intensity Interval Training')
  })

  it('says "Workout" when the type is unknown', () => {
    expect(workoutLabel(undefined)).toBe('Workout')
    expect(workoutLabel('other')).toBe('Workout')
  })
})

describe('healthWeightOffer', () => {
  const TODAY = '2026-11-27'
  const dayNo = (d: string) => Math.floor(Date.parse(`${d}T00:00:00Z`) / 86_400_000)
  const noonToday = new Date(2026, 10, 27, 9).getTime()
  const yesterday = new Date(2026, 10, 26, 9).getTime()

  it('offers a Health weigh-in from today when the app has none today', () => {
    expect(healthWeightOffer({ kg: 82.4, at: noonToday }, dayNo('2026-11-25'), TODAY)).toBe(82.4)
    expect(healthWeightOffer({ kg: 82.4, at: noonToday }, null, TODAY)).toBe(82.4)
  })

  it('offers nothing when the app already has today, the sample is older, or Health gave nothing', () => {
    expect(healthWeightOffer({ kg: 82.4, at: noonToday }, dayNo(TODAY), TODAY)).toBeNull()
    expect(healthWeightOffer({ kg: 82.4, at: yesterday }, dayNo('2026-11-20'), TODAY)).toBeNull()
    expect(healthWeightOffer(null, null, TODAY)).toBeNull()
    expect(healthWeightOffer({ kg: 0, at: noonToday }, null, TODAY)).toBeNull()
  })
})

describe('erasing everything', () => {
  it('removes every sample still in Health, and none already removed', () => {
    expect(writtenSampleIds({ '1': 'a|b', '2': REMOVED, '3': 'c' })).toEqual(['1', '3'])
  })
})
