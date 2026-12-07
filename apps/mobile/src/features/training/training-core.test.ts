import { beforeEach, describe, expect, it } from 'vitest'
import { migrate, type DbAdapter } from '@nutai/db-adapter'
import { openMemoryDb } from '@nutai/db-adapter/node'
import {
  TRAINING_KEYS,
  parseWeekdays,
  resolveTrainingDay,
  rolloverIntoDayCore,
  trainingDayCore,
  trainingDayKey,
  trainingDayTargets,
  weekdayOf,
} from './training-core'

describe('resolveTrainingDay', () => {
  const base = { workoutLogged: false, override: null, healthWorkout: false, weekday: 1, weekdays: [1, 3, 5] }

  it('a logged workout wins over everything', () => {
    expect(resolveTrainingDay({ ...base, workoutLogged: true, override: false })).toEqual({ isTraining: true, source: 'workout' })
  })

  it("today's choice wins over the usual weekdays, both ways", () => {
    expect(resolveTrainingDay({ ...base, override: false })).toEqual({ isTraining: false, source: 'manual' })
    expect(resolveTrainingDay({ ...base, weekday: 2, override: true })).toEqual({ isTraining: true, source: 'manual' })
  })

  it('an Apple Health workout beats the usual weekdays but not an explicit choice', () => {
    expect(resolveTrainingDay({ ...base, weekday: 2, healthWorkout: true })).toEqual({ isTraining: true, source: 'health' })
    expect(resolveTrainingDay({ ...base, weekdays: [], healthWorkout: true })).toEqual({ isTraining: true, source: 'health' })
    expect(resolveTrainingDay({ ...base, override: false, healthWorkout: true })).toEqual({ isTraining: false, source: 'manual' })
    expect(resolveTrainingDay({ ...base, workoutLogged: true, healthWorkout: true })).toEqual({ isTraining: true, source: 'workout' })
  })

  it('falls back to the usual weekdays, and to "none" without any', () => {
    expect(resolveTrainingDay(base)).toEqual({ isTraining: true, source: 'pattern' })
    expect(resolveTrainingDay({ ...base, weekday: 2 })).toEqual({ isTraining: false, source: 'pattern' })
    expect(resolveTrainingDay({ ...base, weekdays: [] })).toEqual({ isTraining: false, source: 'none' })
  })
})

describe('parseWeekdays / weekdayOf', () => {
  it('keeps valid, distinct, sorted weekdays only', () => {
    expect(parseWeekdays('5,1,3,3,9,x,')).toEqual([1, 3, 5])
    expect(parseWeekdays('')).toEqual([])
    expect(parseWeekdays(null)).toEqual([])
  })

  it('reads the local weekday of a date', () => {
    expect(weekdayOf('2026-11-27')).toBe(5) // a Friday
  })
})

describe('trainingDayTargets', () => {
  it('keeps the weekly total for every number of training days', () => {
    for (const base of [1500, 2200, 2847.3, 3600]) {
      for (let n = 0; n <= 7; n++) {
        const t = trainingDayTargets({ baseKcal: base, trainingDaysPerWeek: n })
        expect(n * t.trainingKcal + (7 - n) * t.restKcal).toBeCloseTo(7 * base, 6)
        expect(t.trainingKcal).toBeGreaterThanOrEqual(t.restKcal)
      }
    }
  })

  it('puts training days exactly the shift above rest days', () => {
    const t = trainingDayTargets({ baseKcal: 2800, trainingDaysPerWeek: 4 })
    expect(t.trainingKcal - t.restKcal).toBeCloseTo(200)
    expect(t.trainingKcal).toBeCloseTo(2800 + (200 * 3) / 7)
  })

  it('does not shift when every day is the same type', () => {
    expect(trainingDayTargets({ baseKcal: 2500, trainingDaysPerWeek: 0 })).toEqual({ trainingKcal: 2500, restKcal: 2500 })
    expect(trainingDayTargets({ baseKcal: 2500, trainingDaysPerWeek: 7 })).toEqual({ trainingKcal: 2500, restKcal: 2500 })
  })

  it('never takes a rest day below the floor, and still keeps the weekly total', () => {
    const t = trainingDayTargets({ baseKcal: 1540, trainingDaysPerWeek: 4, floorKcal: 1500 })
    expect(t.restKcal).toBe(1500)
    expect(4 * t.trainingKcal + 3 * t.restKcal).toBeCloseTo(7 * 1540, 6)

    const atFloor = trainingDayTargets({ baseKcal: 1500, trainingDaysPerWeek: 3, floorKcal: 1500 })
    expect(atFloor).toEqual({ trainingKcal: 1500, restKcal: 1500 })
  })
})

describe('trainingDayCore', () => {
  let db: DbAdapter
  const FRIDAY = '2026-11-27'
  const SATURDAY = '2026-11-28'
  const put = (key: string, value: string) => db.run('INSERT OR REPLACE INTO settings (key, value) VALUES (?,?)', [key, value])

  beforeEach(async () => {
    db = openMemoryDb()
    await migrate(db, 0)
    await db.run(`INSERT INTO user_profile (id, sex, units, created_at) VALUES (1, 'male', 'metric', 0)`)
    await db.run(
      `INSERT INTO goals (effective_from, goal_type, target_kcal, target_raw_kcal, protein_g, fat_g, carbs_g, bmr, tdee, adaptive)
       VALUES (0, 'gain', 2800, 2800, 160, 80, 360, 1800, 2500, 1)`,
    )
  })

  it('knows nothing by default and leaves the target alone', async () => {
    expect(await trainingDayCore(db, FRIDAY)).toMatchObject({
      isTraining: false,
      source: 'none',
      eatMore: false,
      baseKcal: 2800,
      adjustedKcal: 2800,
      protein_g: 160,
      experience: 'intermediate',
    })
  })

  it('reads a logged workout, then the choice for the date, then the usual weekdays', async () => {
    await put(TRAINING_KEYS.weekdays, '1,3,5')
    expect(await trainingDayCore(db, FRIDAY)).toMatchObject({ isTraining: true, source: 'pattern' })
    expect(await trainingDayCore(db, SATURDAY)).toMatchObject({ isTraining: false, source: 'pattern' })

    await put(trainingDayKey(FRIDAY), '0')
    expect(await trainingDayCore(db, FRIDAY)).toMatchObject({ isTraining: false, source: 'manual' })

    await db.run(
      `INSERT INTO exercise_entries (local_date, name, kcal, provenance, external_id, logged_at) VALUES (?, 'Lifting', 300, 'manual', NULL, 1)`,
      [FRIDAY],
    )
    expect(await trainingDayCore(db, FRIDAY)).toMatchObject({ isTraining: true, source: 'workout' })
  })

  it('marks a day with an Apple Health workout, names it, and leaves calories on the usual pattern', async () => {
    await put(TRAINING_KEYS.weekdays, '1,3,5')
    await put(TRAINING_KEYS.eatMore, '1')
    const plain = await trainingDayCore(db, SATURDAY)
    const health = await trainingDayCore(db, SATURDAY, { healthWorkoutToday: true, healthWorkoutName: 'Strength Training' })
    expect(health).toMatchObject({ isTraining: true, source: 'health', healthWorkoutName: 'Strength Training' })
    expect(health.adjustedKcal).toBe(plain.adjustedKcal)
    expect(plain.healthWorkoutName).toBeNull()

    await put(trainingDayKey(SATURDAY), '0')
    expect(await trainingDayCore(db, SATURDAY, { healthWorkoutToday: true, healthWorkoutName: 'Running' })).toMatchObject({
      isTraining: false,
      source: 'manual',
      healthWorkoutName: null,
    })
  })

  it('shifts calories only when the option is on, and never protein', async () => {
    await put(TRAINING_KEYS.weekdays, '1,3,5')
    expect((await trainingDayCore(db, FRIDAY)).adjustedKcal).toBe(2800)

    await put(TRAINING_KEYS.eatMore, '1')
    const training = await trainingDayCore(db, FRIDAY)
    const rest = await trainingDayCore(db, SATURDAY)
    expect(training.adjustedKcal).toBe(2914) // 2800 + 200 x 4/7
    expect(rest.adjustedKcal).toBe(2714) // 2800 - 200 x 3/7
    expect(training.protein_g).toBe(160)
    expect(rest.protein_g).toBe(160)
  })

  const workout = (date: string) =>
    db.run(`INSERT INTO exercise_entries (local_date, name, kcal, provenance, external_id, logged_at) VALUES (?, 'Lifting', 300, 'manual', NULL, 1)`, [date])

  it('keeps the weekly total when the real training days differ from the usual ones', async () => {
    await db.run('UPDATE goals SET target_kcal = 2500, target_raw_kcal = 2500')
    await put(TRAINING_KEYS.weekdays, '1,3,5')
    await put(TRAINING_KEYS.eatMore, '1')
    const week = ['2026-11-23', '2026-11-24', '2026-11-25', '2026-11-26', FRIDAY, SATURDAY, '2026-11-29'] // Mon..Sun
    // A workout every day, and a one-tap "training today" on a usual rest day.
    for (const d of week) await workout(d)
    await put(trainingDayKey(SATURDAY), '1')

    const days = await Promise.all(week.map((d) => trainingDayCore(db, d)))
    expect(days.every((d) => d.isTraining && d.source === 'workout')).toBe(true) // the label still follows the workout
    const total = days.reduce((a, d) => a + d.adjustedKcal!, 0)
    expect(Math.abs(total - 7 * 2500)).toBeLessThanOrEqual(4) // whole-kcal rounding only; it was 18,298
    expect(days[5]!.adjustedKcal).toBe(2414) // Saturday keeps its rest-day target
  })

  it('carries rollover against yesterday’s adjusted target, not the base', async () => {
    await db.run('UPDATE goals SET target_kcal = 2500, target_raw_kcal = 2500')
    await put(TRAINING_KEYS.weekdays, '1,3,5')
    // Saturday, a rest day: exactly 2,414 kcal over two meal slots.
    for (const [slot, grams] of [['breakfast', 1000], ['dinner', 1414]] as const) {
      const m = await db.run(
        `INSERT INTO meals (logged_at, local_date, meal_slot, analysis_status, created_at) VALUES (1, ?, ?, 'complete', 1)`,
        [SATURDAY, slot],
      )
      await db.run(
        `INSERT INTO log_items (meal_id, matched_food_source, display_name, grams, gram_pathway, portion_source, snap_energy_kcal, logged_at)
         VALUES (?, 'corpus', 'Food', ?, 'x', 'x', 100, 1)`,
        [Number(m.lastInsertRowId), grams],
      )
    }
    const SUNDAY = '2026-11-29'
    const opts = { enabled: true, capKcal: 200 }
    // Option off: the target was 2,500, so 86 kcal were left.
    expect(await rolloverIntoDayCore(db, SUNDAY, opts)).toBe(86)
    await put(TRAINING_KEYS.eatMore, '1')
    // Option on: Saturday's target was 2,414 and it was met exactly. Nothing to carry.
    expect((await trainingDayCore(db, SATURDAY)).adjustedKcal).toBe(2414)
    expect(await rolloverIntoDayCore(db, SUNDAY, opts)).toBe(0)
    expect(await rolloverIntoDayCore(db, SUNDAY, { enabled: false, capKcal: 200 })).toBe(0)
  })

  it('returns null targets before there is a goal', async () => {
    await db.run('DELETE FROM goals')
    expect(await trainingDayCore(db, FRIDAY)).toMatchObject({ baseKcal: null, adjustedKcal: null, protein_g: null })
  })
})
