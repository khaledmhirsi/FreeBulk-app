import { beforeEach, describe, expect, it } from 'vitest'
import { migrate, type DbAdapter } from '@nutai/db-adapter'
import { openMemoryDb } from '@nutai/db-adapter/node'
import { deleteExerciseCore, recentWorkoutsCore } from '../../data/today-core'
import { exerciseKcal } from '../../exercise/met'
import { EXERCISES, EXERCISE_GROUPS } from './exercises'
import {
  dumbbellTier,
  equipmentOf,
  stackPins,
  startingSet,
  cleanName,
  customExerciseName,
  draftFromSession,
  elapsedMinutes,
  emptyBarSet,
  formatVolume,
  formatWeight,
  fromDisplayWeight,
  lastSessionNamedCore,
  lastSetsForCore,
  lastTimeLine,
  newDraft,
  nextSet,
  parseDraft,
  plateSize,
  platesPerSide,
  recentExercisesCore,
  savedExercises,
  saveWorkoutCore,
  searchExercises,
  sessionLine,
  weekLine,
  startCard,
  sessionSummary,
  snapWeight,
  toDisplayWeight,
  weightFromRuler,
  WEIGHT_SCALE,
  withExercise,
  withExercises,
  withoutSet,
  withSavedSet,
  withSet,
  workoutDetailCore,
  type WorkoutDraft,
} from './workout-core'

describe('plateSize', () => {
  const kg = WEIGHT_SCALE.metric.plates
  it('draws the biggest plate 16 by 88 and the smallest 10 by 40', () => {
    expect(plateSize(25, kg)).toEqual({ w: 16, h: 88 })
    expect(plateSize(1.25, kg)).toEqual({ w: 10, h: 40 })
  })
  it('makes every smaller plate thinner and shorter than the one before', () => {
    const sizes = kg.map((p) => plateSize(p, kg))
    for (let i = 1; i < sizes.length; i++) {
      expect(sizes[i]!.h).toBeLessThan(sizes[i - 1]!.h)
      expect(sizes[i]!.w).toBeLessThan(sizes[i - 1]!.w)
    }
  })
})

describe('weightFromRuler', () => {
  it('keeps a typed weight while the ruler rests on its nearest step', () => {
    expect(weightFromRuler(62, 62.5, 2.5)).toBe(62)
    expect(weightFromRuler(137, 135, 5)).toBe(137)
  })
  it('takes any other step the ruler is dragged to', () => {
    expect(weightFromRuler(62, 65, 2.5)).toBe(65)
    expect(weightFromRuler(62, 60, 2.5)).toBe(60)
  })
  it('follows the ruler from a weight that is already on a step', () => {
    expect(weightFromRuler(60, 62.5, 2.5)).toBe(62.5)
    expect(weightFromRuler(60, 60, 2.5)).toBe(60)
  })
})

describe('platesPerSide', () => {
  it('loads the biggest plates first, for one side of a 20 kg bar', () => {
    expect(platesPerSide(100)).toEqual({ plates: [25, 15], leftoverKg: 0, belowBar: false })
    expect(platesPerSide(60)).toEqual({ plates: [20], leftoverKg: 0, belowBar: false })
    expect(platesPerSide(62.5)).toEqual({ plates: [20, 1.25], leftoverKg: 0, belowBar: false })
    expect(platesPerSide(300).plates).toEqual([25, 25, 25, 25, 25, 15])
  })
  it('is the empty bar at the bar’s own weight', () => {
    expect(platesPerSide(20)).toEqual({ plates: [], leftoverKg: 0, belowBar: false })
  })
  it('flags a weight under the bar, with nothing loaded and nothing left over', () => {
    expect(platesPerSide(15)).toEqual({ plates: [], leftoverKg: 0, belowBar: true })
    expect(platesPerSide(0)).toEqual({ plates: [], leftoverKg: 0, belowBar: true })
  })
  it('reports what the plates cannot make, as kg of the total', () => {
    // 61 kg is 20.5 a side: a 20, and 0.5 a side that no plate covers.
    expect(platesPerSide(61)).toEqual({ plates: [20], leftoverKg: 1, belowBar: false })
  })
  it('takes another bar and another set of plates', () => {
    const lb = WEIGHT_SCALE.imperial
    expect(platesPerSide(135, lb.bar, lb.plates).plates).toEqual([45])
    expect(platesPerSide(225, lb.bar, lb.plates).plates).toEqual([45, 45])
    expect(platesPerSide(50, lb.bar, lb.plates).plates).toEqual([2.5])
  })
})

describe('weights in the person’s unit', () => {
  it('snaps to the ruler’s step and never goes below zero', () => {
    expect(snapWeight(81, 2.5)).toBe(80)
    expect(snapWeight(81.3, 2.5)).toBe(82.5)
    expect(snapWeight(137, 5)).toBe(135)
    expect(snapWeight(-4, 2.5)).toBe(0)
  })
  it('shows kg as stored and converts for pounds', () => {
    expect(toDisplayWeight(62.5, 'metric')).toBe(62.5)
    expect(toDisplayWeight(100, 'imperial')).toBe(220.5)
    expect(fromDisplayWeight(62.5, 'metric')).toBe(62.5)
  })
  it('a weight picked in pounds comes back as the same pounds', () => {
    for (const lb of [45, 135, 225, 315, 660]) expect(toDisplayWeight(fromDisplayWeight(lb, 'imperial'), 'imperial')).toBe(lb)
  })
  it('the two rulers cover the same range, in steps a plate pair can make', () => {
    expect(WEIGHT_SCALE.metric).toMatchObject({ unit: 'kg', bar: 20, step: 2.5, max: 300 })
    expect(WEIGHT_SCALE.imperial).toMatchObject({ unit: 'lb', bar: 45, step: 5, max: 660 })
  })
  it('writes a weight with its unit, and zero as Bodyweight', () => {
    expect(formatWeight(80, 'metric')).toBe('80 kg')
    expect(formatWeight(62.5, 'metric')).toBe(`${(62.5).toLocaleString()} kg`)
    expect(formatWeight(fromDisplayWeight(135, 'imperial'), 'imperial')).toBe('135 lb')
    expect(formatWeight(0, 'imperial')).toBe('Bodyweight')
  })
})

const BENCH = { name: 'Bench Press', sets: [{ reps: 8, weightKg: 80 }, { reps: 8, weightKg: 80 }, { reps: 7, weightKg: 80 }] }
const PULL_UP = { name: 'Pull Up', sets: [{ reps: 10, weightKg: 0 }] }

describe('sessionSummary', () => {
  it('counts exercises and sets and adds up reps times weight', () => {
    expect(sessionSummary([BENCH, PULL_UP])).toEqual({ exercises: 2, sets: 4, volumeKg: 1840 })
  })
  it('does not count an exercise with no sets', () => {
    expect(sessionSummary([BENCH, { name: 'Squat', sets: [] }])).toMatchObject({ exercises: 1, sets: 3 })
    expect(sessionSummary([])).toEqual({ exercises: 0, sets: 0, volumeKg: 0 })
  })
})

describe('the lines a session is written in', () => {
  it('names the length, the exercises and the sets', () => {
    expect(sessionLine({ durationMin: 45, exercises: 5, sets: 16 })).toBe('45 min · 5 exercises · 16 sets')
    expect(sessionLine({ durationMin: null, exercises: 1, sets: 1 })).toBe('1 exercise · 1 set')
  })
  it('counts this week in a plain sentence', () => {
    expect(weekLine(3)).toBe('This week: 3 sessions')
    expect(weekLine(1)).toBe('This week: 1 session')
    expect(weekLine(0)).toBe('This week: no sessions')
  })
  it('offers to start a workout when none is in progress, or one nobody added to', () => {
    const start = { value: 'Start Workout', label: 'Log each set as you go', spoken: 'Start Workout' }
    expect(startCard(null)).toEqual(start)
    expect(startCard(newDraft('Push', 0))).toEqual(start)
  })
  it('offers to resume the workout in progress with its exercise count', () => {
    const one = { ...newDraft('Push', 0), exercises: [{ name: 'Bench Press', sets: [] }] }
    expect(startCard(one)).toEqual({ value: 'Resume Workout', label: 'Push · 1 exercise so far', spoken: 'Resume Workout, Push, 1 exercise so far' })
    const two = { ...one, exercises: [...one.exercises, { name: 'Squat', sets: [] }] }
    expect(startCard(two).label).toBe('Push · 2 exercises so far')
  })
  it('writes last time as one weight and its reps when the weight never changed', () => {
    expect(lastTimeLine(BENCH.sets, 'metric')).toBe('Last time: 80 kg, 8 / 8 / 7')
    expect(lastTimeLine(PULL_UP.sets, 'metric')).toBe('Last time: Bodyweight, 10')
  })
  it('writes each set when the weight changed', () => {
    expect(lastTimeLine([{ reps: 8, weightKg: 80 }, { reps: 6, weightKg: 85 }], 'metric')).toBe('Last time: 8 at 80 kg, 6 at 85 kg')
  })
  it('is nothing without history', () => {
    expect(lastTimeLine([], 'metric')).toBeNull()
  })
})

describe('formatVolume', () => {
  it('writes the total lifted in the person’s unit, to the whole number', () => {
    expect(formatVolume(1840, 'metric')).toBe(`${(1840).toLocaleString()} kg`)
    expect(formatVolume(1000, 'imperial')).toBe(`${(2205).toLocaleString()} lb`)
  })
  it('is nothing for a session with no added weight', () => {
    expect(formatVolume(0, 'metric')).toBeNull()
  })
})

describe('the built-in exercises', () => {
  it('is about fifty lifts in six groups, each name once and in Title Case', () => {
    expect(EXERCISES.length).toBeGreaterThanOrEqual(45)
    expect(EXERCISES.length).toBeLessThanOrEqual(60)
    expect(new Set(EXERCISES.map((e) => e.name.toLowerCase())).size).toBe(EXERCISES.length)
    expect(new Set(EXERCISES.map((e) => e.group))).toEqual(new Set(EXERCISE_GROUPS))
    for (const e of EXERCISES) {
      expect(e.name, e.name).toMatch(/^[A-Z][A-Za-z]*( [A-Z][A-Za-z]*)*$/)
    }
  })
})

describe('searchExercises', () => {
  const names = (query: string, recent: string[] = []) => searchExercises(query, recent).map((m) => m.name)

  it('lists everything for an empty search, recently used first', () => {
    const all = searchExercises('', ['Squat', 'Sled Push'])
    expect(all.slice(0, 2)).toEqual([
      { name: 'Squat', group: 'Legs', recent: true },
      { name: 'Sled Push', group: null, recent: true },
    ])
    // Squat is not listed a second time under its group.
    expect(all).toHaveLength(EXERCISES.length + 1)
  })
  it('matches any part of the name, whatever the case', () => {
    expect(names('PRESS')).toEqual(expect.arrayContaining(['Bench Press', 'Overhead Press', 'Leg Press']))
    expect(names('zzz')).toEqual([])
  })
  it('puts a recent match first, then names where a word starts with the search, then the rest', () => {
    const found = names('row', ['Seated Cable Row', 'Squat'])
    expect(found[0]).toBe('Seated Cable Row')
    expect(found).not.toContain('Squat')
    expect(found).toContain('Barbell Row')
    // "Narrow" holds "row" inside a word, so it comes after every name with a word that starts with it.
    const inside = names('row', ['Narrow Stance Squat'])
    expect(inside).toContain('Narrow Stance Squat')
    expect(names('ben')[0]).toBe('Bench Press')
  })
  it('matches every word of the search', () => {
    expect(names('incline press')).toEqual(expect.arrayContaining(['Incline Bench Press', 'Incline Dumbbell Press']))
    expect(names('incline press')).not.toContain('Bench Press')
  })
})

describe('names a person types', () => {
  it('trims, joins spaces and writes a long dash as a hyphen', () => {
    expect(cleanName('  Sled   Push ')).toBe('Sled Push')
    expect(cleanName('Push \u2014 Heavy')).toBe('Push - Heavy')
    expect(cleanName('Push \u2013 Heavy')).toBe('Push - Heavy')
  })
  it('offers a custom exercise only for a name that is not already listed', () => {
    expect(customExerciseName(' sled push ', searchExercises('sled push', []))).toBe('sled push')
    expect(customExerciseName('bench press', searchExercises('bench press', []))).toBeNull()
    expect(customExerciseName('   ', [])).toBeNull()
  })
})

describe('the workout in progress', () => {
  const T = Date.UTC(2026, 11, 5, 15)
  const start = () => newDraft('Push', T)

  it('starts empty, with nothing open', () => {
    expect(start()).toEqual({ name: 'Push', startedAt: T, exercises: [], open: null })
  })

  it('a new exercise gets one set, not yet saved, with its editor open', () => {
    const d = withExercise(start(), 'Bench Press', [])
    expect(d.exercises).toEqual([{ name: 'Bench Press', sets: [{ reps: 8, weightKg: 20, saved: false }] }])
    expect(d.open).toEqual({ exercise: 0, set: 0 })
  })

  describe('adding several exercises at once', () => {
    const squat = { name: 'Squat', lastTime: [{ reps: 5, weightKg: 100 }] }
    const curl = { name: 'Leg Curl', lastTime: [], fallback: { reps: 8, weightKg: 20 } }

    it('adds each with its first set and opens the first new one', () => {
      const d = withExercises(start(), [squat, curl])
      expect(d.exercises).toEqual([
        { name: 'Squat', sets: [{ reps: 5, weightKg: 100, saved: false }] },
        { name: 'Leg Curl', sets: [{ reps: 8, weightKg: 20, saved: false }] },
      ])
      expect(d.open).toEqual({ exercise: 0, set: 0 })
    })

    it('skips a name already in the workout, ignoring case, and opens the first added', () => {
      const d = withExercises(withExercise(start(), 'Bench Press', []), [{ name: 'bench press', lastTime: [] }, squat])
      expect(d.exercises.map((e) => e.name)).toEqual(['Bench Press', 'Squat'])
      expect(d.open).toEqual({ exercise: 1, set: 0 })
    })

    it('skips a name repeated inside the list, keeping the first spelling', () => {
      const d = withExercises(start(), [squat, { name: 'squat', lastTime: [] }])
      expect(d.exercises.map((e) => e.name)).toEqual(['Squat'])
    })

    it('returns the draft unchanged when nothing is new', () => {
      const d = withExercise(start(), 'Squat', [])
      expect(withExercises(d, [squat])).toBe(d)
      expect(withExercises(d, [])).toBe(d)
    })
  })

  it('the first set starts from last time’s first set', () => {
    const d = withExercise(start(), 'Bench Press', BENCH.sets)
    expect(d.exercises[0]!.sets).toEqual([{ reps: 8, weightKg: 80, saved: false }])
  })

  it('a next set starts from the set before it, then last time’s first set, then 20 kg for 8', () => {
    expect(nextSet([{ reps: 5, weightKg: 100 }], BENCH.sets)).toEqual({ reps: 5, weightKg: 100 })
    expect(nextSet([], BENCH.sets)).toEqual({ reps: 8, weightKg: 80 })
    expect(nextSet([], [])).toEqual({ reps: 8, weightKg: 20 })
  })

  it('with nothing to copy, a pounds lifter starts from the 45 lb bar', () => {
    const first = withExercise(start(), 'Bench Press', [], emptyBarSet('imperial')).exercises[0]!.sets[0]!
    expect(formatWeight(first.weightKg, 'imperial')).toBe('45 lb')
    expect(first.reps).toBe(8)
    expect(emptyBarSet('metric')).toEqual({ reps: 8, weightKg: 20 })
  })

  it('saving a set keeps its numbers, marks it and closes the editor', () => {
    const d = withSavedSet(withExercise(start(), 'Bench Press', []), 0, 0, { reps: 6, weightKg: 82.5 })
    expect(d.exercises[0]!.sets).toEqual([{ reps: 6, weightKg: 82.5, saved: true }])
    expect(d.open).toBeNull()
  })

  it('Add Set copies the set before it and opens the new one', () => {
    const one = withSavedSet(withExercise(start(), 'Bench Press', []), 0, 0, { reps: 6, weightKg: 82.5 })
    const two = withSet(one, 0, [])
    expect(two.exercises[0]!.sets[1]).toEqual({ reps: 6, weightKg: 82.5, saved: false })
    expect(two.open).toEqual({ exercise: 0, set: 1 })
  })

  it('deleting a set closes the editor, and deleting an exercise’s only set removes the exercise', () => {
    let d = withSavedSet(withExercise(start(), 'Bench Press', []), 0, 0, { reps: 6, weightKg: 82.5 })
    d = withSet(d, 0, [])
    d = withExercise(d, 'Squat', [])
    d = withoutSet(d, 0, 1)
    expect(d.exercises.map((e) => [e.name, e.sets.length])).toEqual([['Bench Press', 1], ['Squat', 1]])
    expect(d.open).toBeNull()
    d = withoutSet(d, 0, 0)
    expect(d.exercises.map((e) => e.name)).toEqual(['Squat'])
  })

  it('only saved sets are the workout: an exercise with none is left out', () => {
    let d = withSavedSet(withExercise(start(), 'Bench Press', []), 0, 0, { reps: 6, weightKg: 82.5 })
    d = withSet(d, 0, [])
    d = withExercise(d, 'Squat', [])
    expect(savedExercises(d)).toEqual([{ name: 'Bench Press', sets: [{ reps: 6, weightKg: 82.5 }] }])
  })

  it('repeating a session copies its exercises and sets, none of them saved yet', () => {
    const d = draftFromSession({ name: 'Push', exercises: [BENCH, PULL_UP] }, T)
    expect(d).toMatchObject({ name: 'Push', startedAt: T, open: null })
    expect(d.exercises.map((e) => e.name)).toEqual(['Bench Press', 'Pull Up'])
    expect(d.exercises[0]!.sets).toEqual(BENCH.sets.map((s) => ({ ...s, saved: false })))
    expect(savedExercises(d)).toEqual([])
  })

  it('counts whole minutes since the start, never fewer than zero', () => {
    expect(elapsedMinutes(T, T + 59_000)).toBe(0)
    expect(elapsedMinutes(T, T + 24 * 60_000 + 30_000)).toBe(24)
    expect(elapsedMinutes(T, T - 5000)).toBe(0)
  })

  it('survives being written down and read back', () => {
    const d = withSet(withSavedSet(withExercise(start(), 'Bench Press', []), 0, 0, { reps: 6, weightKg: 82.5 }), 0, [])
    expect(parseDraft(JSON.stringify(d))).toEqual(d)
  })

  it('reads nothing from an empty, broken or misshapen record', () => {
    expect(parseDraft('')).toBeNull()
    expect(parseDraft('{not json')).toBeNull()
    expect(parseDraft('null')).toBeNull()
    expect(parseDraft(JSON.stringify({ name: 'Push', startedAt: 'yesterday', exercises: [] }))).toBeNull()
    expect(parseDraft(JSON.stringify({ name: 'Push', startedAt: T, exercises: [{ name: 'Bench Press', sets: [{ reps: 'eight' }] }] }))).toBeNull()
  })

  it('drops an open editor that points at a set that is not there', () => {
    const d: WorkoutDraft = { ...start(), open: { exercise: 3, set: 0 } }
    expect(parseDraft(JSON.stringify(d))).toEqual(start())
  })
})

describe('lifting sessions in the database', () => {
  const NOW = new Date(2026, 11, 5, 18, 30).getTime()
  const DAY = 86_400_000
  let db: DbAdapter

  beforeEach(async () => {
    db = openMemoryDb()
    await migrate(db, NOW)
  })

  const push = (at = NOW, exercises = [BENCH, PULL_UP]) => saveWorkoutCore(db, { name: 'Push', minutes: 45, exercises, at }, 80)

  it('saves one workout for the day, with its length, its energy and every set in order', async () => {
    const id = await push()
    expect(await db.get('SELECT local_date, name, kcal, provenance, external_id, logged_at, duration_min FROM exercise_entries WHERE id = ?', [id])).toEqual({
      local_date: '2026-12-05',
      name: 'Push',
      kcal: exerciseKcal('weights', 'medium', 80, 45),
      provenance: 'manual',
      external_id: null,
      logged_at: NOW,
      duration_min: 45,
    })
    expect(await db.all('SELECT exercise, exercise_order, set_order, reps, weight_kg, logged_at FROM workout_sets WHERE exercise_entry_id = ? ORDER BY exercise_order, set_order', [id])).toEqual([
      { exercise: 'Bench Press', exercise_order: 0, set_order: 0, reps: 8, weight_kg: 80, logged_at: NOW },
      { exercise: 'Bench Press', exercise_order: 0, set_order: 1, reps: 8, weight_kg: 80, logged_at: NOW },
      { exercise: 'Bench Press', exercise_order: 0, set_order: 2, reps: 7, weight_kg: 80, logged_at: NOW },
      { exercise: 'Pull Up', exercise_order: 1, set_order: 0, reps: 10, weight_kg: 0, logged_at: NOW },
    ])
  })

  it('leaves out an exercise with no sets and keeps the order of the rest', async () => {
    const id = await push(NOW, [{ name: 'Squat', sets: [] }, PULL_UP])
    expect(await db.all('SELECT exercise, exercise_order FROM workout_sets WHERE exercise_entry_id = ?', [id])).toEqual([{ exercise: 'Pull Up', exercise_order: 0 }])
  })

  it('writes nothing for a workout with no sets, or with a length or a set that cannot be real', async () => {
    await expect(push(NOW, [{ name: 'Squat', sets: [] }])).rejects.toThrow()
    await expect(saveWorkoutCore(db, { name: 'Push', minutes: 0, exercises: [BENCH], at: NOW }, 80)).rejects.toThrow()
    await expect(push(NOW, [{ name: 'Squat', sets: [{ reps: 0, weightKg: 100 }] }])).rejects.toThrow()
    await expect(push(NOW, [{ name: 'Squat', sets: [{ reps: 5, weightKg: -5 }] }])).rejects.toThrow()
    expect(await db.all('SELECT id FROM exercise_entries')).toEqual([])
    expect(await db.all('SELECT id FROM workout_sets')).toEqual([])
  })

  it('stores a typed name without a long dash, and a blank one as Workout', async () => {
    const a = await saveWorkoutCore(db, { name: ' Push \u2014 Heavy ', minutes: 30, exercises: [BENCH], at: NOW }, 80)
    const b = await saveWorkoutCore(db, { name: '  ', minutes: 30, exercises: [BENCH], at: NOW }, 80)
    expect((await workoutDetailCore(db, a))!.name).toBe('Push - Heavy')
    expect((await workoutDetailCore(db, b))!.name).toBe('Workout')
  })

  it('reads a session back as exercises and sets', async () => {
    const id = await push()
    expect(await workoutDetailCore(db, id)).toEqual({
      id,
      name: 'Push',
      date: '2026-12-05',
      loggedAt: NOW,
      kcal: exerciseKcal('weights', 'medium', 80, 45),
      durationMin: 45,
      exercises: [BENCH, PULL_UP],
    })
    expect(await workoutDetailCore(db, id + 1)).toBeNull()
  })

  it('keeps two cards of the same exercise apart', async () => {
    const id = await push(NOW, [PULL_UP, BENCH, PULL_UP])
    expect((await workoutDetailCore(db, id))!.exercises.map((e) => e.name)).toEqual(['Pull Up', 'Bench Press', 'Pull Up'])
  })

  it('lists a session in Recent with its length, exercises and sets', async () => {
    await push()
    expect(await recentWorkoutsCore(db, 10)).toMatchObject([{ name: 'Push', durationMin: 45, exercises: 2, sets: 4 }])
  })

  it('finds the sets of the most recent session that had an exercise, whatever the case', async () => {
    await push(NOW - 2 * DAY, [{ name: 'Bench Press', sets: [{ reps: 5, weightKg: 70 }] }])
    await push(NOW - DAY)
    await push(NOW, [PULL_UP])
    expect(await lastSetsForCore(db, 'bench press')).toEqual(BENCH.sets)
    expect(await lastSetsForCore(db, 'Squat')).toEqual([])
  })

  it('finds the last lifting session, of any name or of one name', async () => {
    expect(await lastSessionNamedCore(db)).toBeNull()
    const pushId = await push(NOW - DAY)
    const legsId = await saveWorkoutCore(db, { name: 'Legs', minutes: 50, exercises: [BENCH], at: NOW }, 80)
    // A workout with no sets is not a session to repeat.
    await db.run(`INSERT INTO exercise_entries (local_date, name, kcal, provenance, external_id, logged_at) VALUES ('2026-12-05', 'Run', 300, 'manual', NULL, ?)`, [NOW + 1000])
    expect(await lastSessionNamedCore(db)).toEqual({ id: legsId, name: 'Legs' })
    expect(await lastSessionNamedCore(db, 'push')).toEqual({ id: pushId, name: 'Push' })
    expect(await lastSessionNamedCore(db, 'Pull')).toBeNull()
  })

  it('lists the exercises used most recently, each once', async () => {
    await push(NOW - DAY, [{ name: 'Squat', sets: [{ reps: 5, weightKg: 100 }] }, BENCH])
    await push(NOW, [PULL_UP, BENCH])
    expect(await recentExercisesCore(db)).toEqual(['Pull Up', 'Bench Press', 'Squat'])
    expect(await recentExercisesCore(db, 1)).toEqual(['Pull Up'])
  })

  it('a deleted session is gone from every read', async () => {
    const id = await push()
    await deleteExerciseCore(db, id)
    expect(await workoutDetailCore(db, id)).toBeNull()
    expect(await lastSetsForCore(db, 'Bench Press')).toEqual([])
    expect(await lastSessionNamedCore(db)).toBeNull()
    expect(await recentExercisesCore(db)).toEqual([])
  })
})

describe('equipmentOf', () => {
  it('draws each built-in lift on what it is done with', () => {
    const by = (kind: string) => EXERCISES.filter((e) => equipmentOf(e.name) === kind).map((e) => e.name)
    expect(by('dumbbell')).toEqual(
      expect.arrayContaining(['Dumbbell Bench Press', 'Incline Dumbbell Press', 'Dumbbell Row', 'Dumbbell Curl', 'Hammer Curl', 'Lateral Raise', 'Goblet Squat', 'Arnold Press']),
    )
    expect(by('machine')).toEqual(expect.arrayContaining(['Cable Crossover', 'Lat Pulldown', 'Triceps Pushdown', 'Leg Press', 'Cable Crunch', 'Seated Cable Row']))
    expect(by('bodyweight')).toEqual(expect.arrayContaining(['Push Up', 'Pull Up', 'Chin Up', 'Chest Dip', 'Plank', 'Crunch']))
    expect(by('barbell')).toEqual(expect.arrayContaining(['Bench Press', 'Squat', 'Deadlift', 'Barbell Row', 'Overhead Press', 'Hip Thrust']))
  })
  it('reads a custom name the same way, and calls anything unknown a barbell', () => {
    expect(equipmentOf('db shoulder press')).toBe('dumbbell')
    expect(equipmentOf('Smith Machine Squat')).toBe('machine')
    expect(equipmentOf('Zercher Squat')).toBe('barbell')
  })
})

describe('startingSet', () => {
  it('starts each kind of lift at a weight it is actually done with', () => {
    expect(startingSet('barbell', 'metric')).toEqual({ reps: 8, weightKg: 20 })
    expect(startingSet('dumbbell', 'metric')).toEqual({ reps: 8, weightKg: 10 })
    expect(startingSet('machine', 'metric')).toEqual({ reps: 8, weightKg: 20 })
    expect(startingSet('bodyweight', 'metric')).toEqual({ reps: 8, weightKg: 0 })
    expect(toDisplayWeight(startingSet('dumbbell', 'imperial').weightKg, 'imperial')).toBe(20)
  })
})

describe('dumbbellTier', () => {
  it('ranks a dumbbell by its weight, heaviest first, like the plates', () => {
    expect([50, 40, 30, 22.5, 15, 10, 5, 2].map(dumbbellTier)).toEqual([0, 0, 1, 2, 3, 4, 5, 6])
  })
})

describe('stackPins', () => {
  it('pins the stack at the plate that holds the weight, never off either end', () => {
    expect(stackPins(0, 100, 10)).toBe(0)
    expect(stackPins(5, 100, 10)).toBe(1)
    expect(stackPins(50, 100, 10)).toBe(5)
    expect(stackPins(400, 100, 10)).toBe(10)
  })
})
