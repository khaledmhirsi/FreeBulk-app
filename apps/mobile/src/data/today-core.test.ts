import { rolloverIntoDayCore } from '../features/training/training-core'
import { beforeEach, describe, expect, it } from 'vitest'
import { migrate, type DbAdapter } from '@nutai/db-adapter'
import { openMemoryDb } from '@nutai/db-adapter/node'
import {
  addDays,
  computeBudget,
  dayTotalsCore,
  deleteExerciseCore,
  recentWorkoutsCore,
  endOfLocalDay,
  exerciseForDayCore,
  goalForDayCore,
  microReferences,
  restoreExerciseCore,
  rolloverIntoCore,
  workoutLogCore,
} from './today-core'
import { loadPreferencesCore, setPreferenceCore, DEFAULT_PREFERENCES } from './preferences-core'

let db: DbAdapter

const TODAY = '2026-10-16'
const YESTERDAY = '2026-10-15'
const NOON = (date: string) => endOfLocalDay(date) - 12 * 3_600_000

beforeEach(async () => {
  db = openMemoryDb()
  await db.exec('PRAGMA foreign_keys = ON;')
  await migrate(db, NOON(TODAY))
})

async function goal(targetKcal: number, effectiveFrom: number) {
  await db.run(
    `INSERT INTO goals (effective_from, goal_type, target_kcal, target_raw_kcal, protein_g, fat_g, carbs_g, bmr, tdee)
     VALUES (?, 'lose', ?, ?, 150, 60, 200, 1700, 2400)`,
    [effectiveFrom, targetKcal, targetKcal],
  )
}

/** One meal of `kcal` in `slot` on `date`. 100 g of a 100 kcal/100 g food × kcal/100. */
async function meal(date: string, slot: string, kcal: number, status = 'complete') {
  const t = NOON(date)
  const m = await db.run(
    `INSERT INTO meals (logged_at, local_date, meal_slot, analysis_status, created_at) VALUES (?,?,?,?,?)`,
    [t, date, slot, status, t],
  )
  await db.run(
    `INSERT INTO log_items (meal_id, matched_food_source, display_name, grams, gram_pathway, portion_source,
                            snap_energy_kcal, snap_protein_g, snap_fat_g, snap_carb_g, logged_at)
     VALUES (?, 'corpus', 'Food', ?, 'x', 'x', 100, 10, 5, 10, ?)`,
    [Number(m.lastInsertRowId), kcal, t],
  )
}

describe('date helpers', () => {
  it('crosses month and year boundaries', () => {
    expect(addDays('2026-03-01', -1)).toBe('2026-02-28')
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01')
  })
})

describe('dayTotalsCore', () => {
  it('ignores pending scans in the sum but counts them', async () => {
    await meal(TODAY, 'breakfast', 400)
    await meal(TODAY, 'lunch', 999, 'analyzing')
    const t = await dayTotalsCore(db, TODAY)
    expect(Math.round(t.kcal)).toBe(400)
    expect(t.pendingCount).toBe(1)
  })

  it('reports micro coverage so a missing sodium value is never shown as 0 mg eaten', async () => {
    await meal(TODAY, 'breakfast', 100)
    const t = await dayTotalsCore(db, TODAY)
    expect(t.sodium_mg).toBe(0)
    expect(t.microCoverage).toBe(0)
  })
})

describe('microReferences', () => {
  it('scales fiber with the calorie target and refuses a total-sugar target', () => {
    expect(microReferences(2000)).toEqual({ fiberTarget_g: 28, sodiumLimit_mg: 2300, sugarTarget_g: null })
  })
})

describe('rolloverIntoCore', () => {
  beforeEach(async () => {
    await goal(2000, NOON(YESTERDAY) - 86_400_000 * 10)
  })

  it('carries yesterday’s unused calories, capped', async () => {
    await meal(YESTERDAY, 'breakfast', 500)
    await meal(YESTERDAY, 'dinner', 900)
    expect(await rolloverIntoCore(db, TODAY, { enabled: true, capKcal: 200, targetKcal: 2000 })).toBe(200)
    expect(await rolloverIntoCore(db, TODAY, { enabled: true, capKcal: 1000, targetKcal: 2000 })).toBe(600)
  })

  it('is zero when disabled or when yesterday went over', async () => {
    await meal(YESTERDAY, 'breakfast', 1200)
    await meal(YESTERDAY, 'dinner', 1200)
    expect(await rolloverIntoCore(db, TODAY, { enabled: false, capKcal: 200, targetKcal: 2000 })).toBe(0)
    expect(await rolloverIntoCore(db, TODAY, { enabled: true, capKcal: 200, targetKcal: 2000 })).toBe(0)
  })

  it('never rewards a half-logged day', async () => {
    // One slot only: not complete enough to trust, so forgetting dinner earns nothing.
    await meal(YESTERDAY, 'breakfast', 300)
    expect(await rolloverIntoCore(db, TODAY, { enabled: true, capKcal: 200, targetKcal: 2000 })).toBe(0)
  })

  it('reads the target that was in force yesterday, not today’s', async () => {
    await goal(1500, NOON(TODAY))
    await meal(YESTERDAY, 'breakfast', 800)
    await meal(YESTERDAY, 'dinner', 1100)
    // 2000 − 1900 = 100. Today's new 1500 target would have made it 0.
    expect(await rolloverIntoDayCore(db, TODAY, { enabled: true, capKcal: 200 })).toBe(100)
  })
})

describe('goalForDayCore', () => {
  const OFF = { eatMore: false, adjustedKcal: null }

  beforeEach(async () => {
    await goal(2000, NOON(YESTERDAY) - 86_400_000 * 10)
    // Today's row changes everything, protein and fat included.
    await db.run(
      `INSERT INTO goals (effective_from, goal_type, target_kcal, target_raw_kcal, protein_g, fat_g, carbs_g, bmr, tdee)
       VALUES (?, 'gain', 2800, 2800, 180, 80, 0, 1700, 2400)`,
      [NOON(TODAY)],
    )
  })

  it('reads a past day against the one goal row in force that day, never a mix with today’s', async () => {
    // trainingDayCore hands back that day's kcal even with the option off; it must not count as a shift.
    const past = await goalForDayCore(db, YESTERDAY, { eatMore: false, adjustedKcal: 2000 })
    expect(past).toMatchObject({ goalType: 'lose', targetKcal: 2000, protein_g: 150, fat_g: 60 })
    expect(past!.carbs_g).toBe((2000 - 150 * 4 - 60 * 9) / 4)
    expect(await goalForDayCore(db, TODAY, OFF)).toMatchObject({ goalType: 'gain', targetKcal: 2800, protein_g: 180, fat_g: 80 })
  })

  it('moves kcal, and carbs with it, only when eat-more is on', async () => {
    const day = await goalForDayCore(db, YESTERDAY, { eatMore: true, adjustedKcal: 2100 })
    expect(day).toMatchObject({ targetKcal: 2100, protein_g: 150, fat_g: 60 })
    expect(day!.carbs_g).toBe((2100 - 150 * 4 - 60 * 9) / 4)
  })

  it('uses the first goal for a day before there was one, and is null with no goal at all', async () => {
    expect(await goalForDayCore(db, '2026-01-01', OFF)).toMatchObject({ targetKcal: 2000, protein_g: 150 })
    await db.run('DELETE FROM goals')
    expect(await goalForDayCore(db, TODAY, OFF)).toBeNull()
  })
})

describe('computeBudget', () => {
  it('only adds burned calories when opted in', () => {
    const base = { baseKcal: 2000, rolloverKcal: 100, manualBurnedKcal: 300, healthActiveKcal: 250 }
    expect(computeBudget({ ...base, addBurned: false })).toMatchObject({ burnedKcal: 550, burnedAddedKcal: 0, targetKcal: 2100 })
    expect(computeBudget({ ...base, addBurned: true })).toMatchObject({ burnedAddedKcal: 550, targetKcal: 2650 })
  })
})

describe('exerciseForDayCore', () => {
  it('sums only manual entries into manualKcal', async () => {
    const t = NOON(TODAY)
    await db.run(`INSERT INTO exercise_entries (local_date, name, kcal, provenance, external_id, logged_at) VALUES (?,?,?,?,?,?)`, [TODAY, 'Run', 300, 'manual', null, t])
    await db.run(`INSERT INTO exercise_entries (local_date, name, kcal, provenance, external_id, logged_at) VALUES (?,?,?,?,?,?)`, [TODAY, 'Watch', 200, 'healthkit', 'hk:1', t])
    const ex = await exerciseForDayCore(db, TODAY)
    expect(ex.entries).toHaveLength(2)
    expect(ex.manualKcal).toBe(300)
  })

  it('a deleted workout can be put back exactly', async () => {
    await db.run(`INSERT INTO exercise_entries (local_date, name, kcal, provenance, external_id, logged_at) VALUES (?,?,?,?,?,?)`, [TODAY, 'Run', 300, 'manual', null, NOON(TODAY)])
    const before = await exerciseForDayCore(db, TODAY)
    const removed = await deleteExerciseCore(db, before.entries[0]!.id)
    expect((await exerciseForDayCore(db, TODAY)).manualKcal).toBe(0)
    await restoreExerciseCore(db, removed!)
    expect(await exerciseForDayCore(db, TODAY)).toEqual(before)
  })

  const SETS = 'SELECT exercise_entry_id, exercise, exercise_order, set_order, reps, weight_kg, logged_at FROM workout_sets ORDER BY exercise_order, set_order'
  const lift = async (name: string) => {
    const t = NOON(TODAY)
    const id = Number(
      (await db.run(`INSERT INTO exercise_entries (local_date, name, kcal, provenance, external_id, logged_at, duration_min) VALUES (?,?,?,?,?,?,?)`, [TODAY, name, 250, 'manual', null, t, 45]))
        .lastInsertRowId,
    )
    for (const [order, reps] of [8, 7].entries()) {
      await db.run(`INSERT INTO workout_sets (exercise_entry_id, exercise, exercise_order, set_order, reps, weight_kg, logged_at) VALUES (?,?,?,?,?,?,?)`, [id, 'Bench Press', 0, order, reps, 80, t])
    }
    return id
  }

  it('counts the sets of a lifting session, and none for any other workout', async () => {
    await lift('Push')
    await db.run(`INSERT INTO exercise_entries (local_date, name, kcal, provenance, external_id, logged_at) VALUES (?,?,?,?,?,?)`, [TODAY, 'Run', 300, 'manual', null, NOON(TODAY) + 1])
    expect((await exerciseForDayCore(db, TODAY)).entries.map((e) => [e.name, e.sets])).toEqual([['Push', 2], ['Run', 0]])
  })

  it('reads a name stored with a dash the way a new one is stored', async () => {
    await db.run(`INSERT INTO exercise_entries (local_date, name, kcal, provenance, external_id, logged_at) VALUES (?,?,?,?,?,?)`, [TODAY, 'Weight lifting — medium, 60 min', 300, 'manual', null, NOON(TODAY)])
    expect((await exerciseForDayCore(db, TODAY)).entries[0]!.name).toBe('Weight Lifting, Medium, 60 min')
    expect((await recentWorkoutsCore(db, 10))[0]!.name).toBe('Weight Lifting, Medium, 60 min')
  })

  it('deleting a lifting session deletes its sets, and no other session’s', async () => {
    const push = await lift('Push')
    const pull = await lift('Pull')
    await deleteExerciseCore(db, push)
    const left = await db.all<{ exercise_entry_id: number }>(SETS)
    expect(left).toHaveLength(2)
    expect(left.every((s) => s.exercise_entry_id === pull)).toBe(true)
  })

  it('undo puts a lifting session back with its length and its sets', async () => {
    const id = await lift('Push')
    const sets = await db.all(SETS)
    const removed = await deleteExerciseCore(db, id)
    expect(await db.all(SETS)).toEqual([])
    await restoreExerciseCore(db, removed!)
    expect(await db.get('SELECT id, name, duration_min FROM exercise_entries')).toEqual({ id, name: 'Push', duration_min: 45 })
    expect(await db.all(SETS)).toEqual(sets)
  })

  it('undo ties the sets to the workout’s new id when a newer workout took the old one', async () => {
    const id = await lift('Push')
    const removed = await deleteExerciseCore(db, id)
    await db.run(`INSERT INTO exercise_entries (id, local_date, name, kcal, provenance, external_id, logged_at) VALUES (?,?,?,?,?,?,?)`, [id, TODAY, 'Run', 300, 'manual', null, NOON(TODAY)])
    await restoreExerciseCore(db, removed!)
    const restored = await db.get<{ id: number }>(`SELECT id FROM exercise_entries WHERE name = 'Push'`)
    expect(restored!.id).not.toBe(id)
    expect((await db.all<{ exercise_entry_id: number }>(SETS)).map((s) => s.exercise_entry_id)).toEqual([restored!.id, restored!.id])
  })
})

describe('preferences', () => {
  it('defaults when nothing is stored', async () => {
    expect(await loadPreferencesCore(db)).toEqual(DEFAULT_PREFERENCES)
  })

  it('reads onboarding keys and falls back to the profile’s units', async () => {
    await db.run(`INSERT INTO user_profile (id, units, created_at) VALUES (1, 'imperial', 0)`)
    await db.run(`INSERT INTO settings (key, value) VALUES ('calories.rollover','true'), ('today.emphasis','protein'), ('calories.rolloverCapKcal','150')`)
    const p = await loadPreferencesCore(db)
    expect(p).toMatchObject({ units: 'imperial', rollover: true, rolloverCapKcal: 150, todayEmphasis: 'protein' })
  })

  it('writes units to both stores', async () => {
    await db.run(`INSERT INTO user_profile (id, units, created_at) VALUES (1, 'imperial', 0)`)
    await setPreferenceCore(db, 'units', 'metric')
    expect((await loadPreferencesCore(db)).units).toBe('metric')
    expect((await db.get<{ units: string }>('SELECT units FROM user_profile WHERE id = 1'))?.units).toBe('metric')
  })
})

describe('workoutLogCore', () => {
  const workout = (date: string, name: string, kcal: number, at: number, provenance = 'manual') =>
    db.run(`INSERT INTO exercise_entries (local_date, name, kcal, provenance, external_id, logged_at) VALUES (?,?,?,?,?,?)`, [
      date,
      name,
      kcal,
      provenance,
      provenance === 'manual' ? null : `hk:${at}`,
      at,
    ])

  it('is empty with nothing logged', async () => {
    expect(await workoutLogCore(db, TODAY)).toEqual({ recent: [], week: [0, 0, 0, 0, 0, 0, 0] })
  })

  it('lists the newest workouts first, across days, up to the limit', async () => {
    await workout(addDays(TODAY, -20), 'Old Run', 200, NOON(addDays(TODAY, -20)))
    await workout(YESTERDAY, 'Weights', 250, NOON(YESTERDAY))
    await workout(TODAY, 'Run', 300, NOON(TODAY))
    await workout(TODAY, 'Watch', 0, NOON(TODAY) + 1000, 'healthkit')
    const { recent } = await workoutLogCore(db, TODAY, 3)
    expect(recent.map((w) => [w.name, w.date, w.kcal])).toEqual([
      ['Watch', TODAY, 0],
      ['Run', TODAY, 300],
      ['Weights', YESTERDAY, 250],
    ])
    expect(recent[0]!.loggedAt).toBe(NOON(TODAY) + 1000)
  })

  it('carries the length, exercises and sets of a lifting session, and zeros for a plain workout', async () => {
    await workout(YESTERDAY, 'Run', 300, NOON(YESTERDAY))
    const id = Number((await workout(TODAY, 'Push', 250, NOON(TODAY))).lastInsertRowId)
    await db.run('UPDATE exercise_entries SET duration_min = 45 WHERE id = ?', [id])
    const set = (exercise: string, exerciseOrder: number, setOrder: number) =>
      db.run(`INSERT INTO workout_sets (exercise_entry_id, exercise, exercise_order, set_order, reps, weight_kg, logged_at) VALUES (?,?,?,?,8,80,?)`, [id, exercise, exerciseOrder, setOrder, NOON(TODAY)])
    await set('Bench Press', 0, 0)
    await set('Bench Press', 0, 1)
    await set('Overhead Press', 1, 0)
    const { recent } = await workoutLogCore(db, TODAY)
    expect(recent.map((w) => [w.name, w.durationMin, w.exercises, w.sets])).toEqual([
      ['Push', 45, 2, 3],
      ['Run', null, 0, 0],
    ])
  })

  it('counts workouts per day over the seven days ending today, oldest first', async () => {
    await workout(addDays(TODAY, -7), 'Too Old', 100, NOON(addDays(TODAY, -7)))
    await workout(addDays(TODAY, -6), 'Run', 100, NOON(addDays(TODAY, -6)))
    await workout(YESTERDAY, 'Run', 100, NOON(YESTERDAY))
    await workout(YESTERDAY, 'Weights', 100, NOON(YESTERDAY) + 1)
    await workout(TODAY, 'Run', 100, NOON(TODAY))
    expect((await workoutLogCore(db, TODAY)).week).toEqual([1, 0, 0, 0, 0, 2, 1])
  })
})
