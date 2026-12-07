import { beforeEach, describe, expect, it } from 'vitest'
import { migrate, type DbAdapter } from '@nutai/db-adapter'
import { openMemoryDb } from '@nutai/db-adapter/node'
import { addDays } from '../../data/today-core'
import { REGIONS, musclesOf, type Region } from './muscles'
import { newDraft, saveWorkoutCore, type WorkoutDraft } from './workout-core'
import {
  ago,
  beats,
  muscleHistoryCore,
  parseMuscleSettings,
  topSet,
  withDraftSets,
  daysSinceTrained,
  effectiveByDay,
  finishFill,
  lastStep,
  liftingSessionsCore,
  milestoneLine,
  restedLongest,
  restedText,
  sessionSteps,
  setsText,
  weekLifts,
  weekSets,
  weekStep,
} from './muscle-map-core'

const D = '2026-12-02'

describe('effectiveByDay', () => {
  it('counts 1 per primary set and 0.5 per secondary set', () => {
    const eff = effectiveByDay([{ date: D, exercise: 'Bench Press', sets: 4 }], {})
    expect(eff.get(D)).toMatchObject({ chest: 4, shoulders: 2, triceps: 2 })
    const dl = effectiveByDay([{ date: D, exercise: 'Deadlift', sets: 3 }], {}).get(D)
    expect(dl).toMatchObject({ glutes: 3, hamstrings: 3, lowerBack: 1.5 })
  })

  it('ignores adductors and unknown lifts, counts custom lifts', () => {
    const sq = effectiveByDay([{ date: D, exercise: 'Squat', sets: 2 }], {}).get(D)
    expect(sq).not.toHaveProperty('adductors')
    const lift = { date: D, exercise: 'Cable Y Raise', sets: 3 }
    expect(effectiveByDay([lift], {}).get(D)).toBeUndefined()
    const custom = { 'cable y raise': { primary: ['shoulders'], secondary: ['traps'] } } as const
    expect(effectiveByDay([lift], custom).get(D)).toEqual({ shoulders: 3, traps: 1.5 })
  })
})

describe('daysSinceTrained', () => {
  const eff = (m: Record<string, Partial<Record<Region, number>>>) => new Map(Object.entries(m))
  it('needs 2 effective sets, ignores future days, takes the latest', () => {
    const since = daysSinceTrained(
      eff({
        '2026-11-20': { chest: 2, abs: 1.5 },
        '2026-11-28': { chest: 3 },
        '2026-12-05': { chest: 5, lats: 5 },
      }),
      D,
    )
    expect(since.chest).toBe(4)
    expect(since.abs).toBeNull()
    expect(since.lats).toBeNull()
    expect(since.quads).toBeNull()
  })
})

describe('steps', () => {
  it('lastStep', () => {
    expect([0, 1, 2, 3, 4, 6, 7, 13, 14, null].map(lastStep)).toEqual([5, 5, 4, 3, 2, 2, 1, 1, 0, 0])
  })
  it('weekStep', () => {
    expect([0, 0.5, 3.5, 4, 6.5, 7, 9.5, 10, 14.5, 15].map(weekStep)).toEqual([0, 1, 1, 2, 2, 3, 3, 4, 4, 5])
  })
})

describe('weekSets', () => {
  const e = new Map([
    ['2026-11-29', { chest: 9 }],
    ['2026-11-30', { chest: 1 }],
    ['2026-12-02', { chest: 2 }],
    ['2026-12-03', { chest: 4 }],
  ])
  it('runs Monday through today, or through Monday plus uptoIndex', () => {
    expect(weekSets(e, D).chest).toBe(3)
    expect(weekSets(e, D, 0).chest).toBe(1)
  })
  it('counts Sunday as the last day of the week, not next Monday', () => {
    const w = new Map([
      ['2026-11-30', { chest: 1 }],
      ['2026-12-06', { chest: 2 }],
      ['2026-12-07', { chest: 8 }],
    ])
    expect(weekSets(w, '2026-12-06').chest).toBe(3)
  })
  it('clamps uptoIndex to Monday through today, so no future day is painted', () => {
    expect(weekSets(e, D, 6).chest).toBe(3)
    expect(weekSets(e, D, 2).chest).toBe(3)
    expect(weekSets(e, D, -1).chest).toBe(1)
  })
})

describe('weekLifts', () => {
  const h = (days: { date: string; exercise: string; sets: number }[]) => ({ days, lastTop: new Map(), firstDate: '2026-11-01' })
  it('lists this week by lift: main muscle sets, helpers as a half', () => {
    const history = h([
      { date: '2026-11-29', exercise: 'Overhead Press', sets: 5 },
      { date: '2026-11-30', exercise: 'Overhead Press', sets: 3 },
      { date: '2026-12-01', exercise: 'Bench Press', sets: 4 },
      { date: '2026-12-02', exercise: 'Cable Lateral Raise', sets: 1 },
      { date: '2026-12-03', exercise: 'Overhead Press', sets: 9 },
    ])
    expect(weekLifts(history, 'shoulders', D, {})).toEqual([
      { text: 'Overhead Press 3 sets', sets: 3 },
      { text: 'Bench Press ½ × 4 = 2 sets', sets: 2 },
      { text: 'Cable Lateral Raise 1 set', sets: 1 },
    ])
  })
  it('adds up a lift across days, matches names case-insensitively and shows half sets with one decimal', () => {
    const history = h([
      { date: '2026-11-30', exercise: 'Bench Press', sets: 2 },
      { date: '2026-12-02', exercise: 'bench press', sets: 1 },
      { date: '2026-12-02', exercise: 'Mystery Lift', sets: 4 },
    ])
    expect(weekLifts(history, 'triceps', D, {})).toEqual([{ text: 'Bench Press ½ × 3 = 1.5 sets', sets: 1.5 }])
    expect(weekLifts(history, 'chest', D, {})).toEqual([{ text: 'Bench Press 3 sets', sets: 3 }])
    expect(weekLifts(history, 'calves', D, {})).toEqual([])
  })
  it('counts a custom lift by the muscles its owner picked', () => {
    const history = h([{ date: D, exercise: 'Cable Y Raise', sets: 2 }])
    expect(weekLifts(history, 'traps', D, { 'cable y raise': { primary: ['shoulders'], secondary: ['traps'] } })).toEqual([
      { text: 'Cable Y Raise ½ × 2 = 1 set', sets: 1 },
    ])
  })
})

describe('setsText', () => {
  it('says set or sets, with one decimal only when needed', () => {
    expect(setsText(1)).toBe('1 set')
    expect(setsText(6)).toBe('6 sets')
    expect(setsText(4.5)).toBe('4.5 sets')
    expect(setsText(1234)).toBe('1,234 sets')
  })
})

describe('restedLongest', () => {
  const today = '2026-12-07'
  const since = Object.fromEntries(REGIONS.map((r) => [r, null])) as Record<Region, number | null>
  Object.assign(since, { forearms: 9, abs: 9, biceps: 5, chest: 0, lats: 31 })
  it('needs 14 days of history', () => {
    expect(restedLongest(since, addDays(today, -13), today, [])).toEqual([])
    expect(restedLongest(since, null, today, [])).toEqual([])
    expect(restedLongest(since, addDays(today, -14), today, []).length).toBe(3)
  })
  it('sorts longest first, ties by REGIONS order, and honours hidden', () => {
    const first = addDays(today, -14)
    const names = (h: Region[]) => restedLongest(since, first, today, h).map((r) => [r.region, r.days])
    const tied = REGIONS.indexOf('forearms') < REGIONS.indexOf('abs') ? ['forearms', 'abs'] : ['abs', 'forearms']
    expect(names([])).toEqual([[tied[0], 9], [tied[1], 9], ['biceps', 5]])
    expect(names(['abs']).map((x) => x[0])).toEqual(['forearms', 'biceps'])
  })
})

describe('text', () => {
  const l = [
    { region: 'forearms', days: 9 },
    { region: 'abs', days: 9 },
    { region: 'biceps', days: 5 },
    { region: 'calves', days: 4 },
    { region: 'traps', days: 3 },
  ] as const
  it('restedText', () => {
    expect(restedText(l.slice(0, 3))).toBe('Forearms 9 d · Abs 9 d · Biceps 5 d')
    expect(restedText(l)).toBe('Forearms 9 d · Abs 9 d · Biceps 5 d and 2 more')
  })
  it('ago', () => {
    expect([null, 0, 1, 9].map(ago)).toEqual(['not trained yet', 'today', '1 day ago', '9 days ago'])
  })
})

describe('muscle history', () => {
  const NOW = new Date(2026, 11, 7, 12, 0).getTime()
  const DAY = 86_400_000
  const TODAY = '2026-12-07'
  let db: DbAdapter
  beforeEach(async () => {
    db = openMemoryDb()
    await migrate(db, NOW)
  })
  const save = (at: number, name: string, sets: [number, number][]) =>
    saveWorkoutCore(db, { name: 'W', minutes: 30, at, exercises: [{ name, sets: sets.map(([reps, weightKg]) => ({ reps, weightKg })) }] }, 80)

  it('reads 30 days, the latest session top per lift, and the first day ever', async () => {
    await save(NOW - 31 * DAY, 'Squat', [[5, 100]])
    await save(NOW - 5 * DAY, 'Bench Press', [[6, 80], [5, 85]])
    await save(NOW - 2 * DAY, 'bench press', [[8, 80]])
    const h = await muscleHistoryCore(db, TODAY)
    expect(h.days).toEqual([
      { date: '2026-12-02', exercise: 'Bench Press', sets: 2 },
      { date: '2026-12-05', exercise: 'bench press', sets: 1 },
    ])
    expect(h.lastTop.get('bench press')).toEqual({ reps: 8, weightKg: 80 })
    expect(h.lastTop.has('squat')).toBe(false)
    expect(h.firstDate).toBe('2026-11-06')
  })

  it('is empty with no sessions', async () => {
    const h = await muscleHistoryCore(db, TODAY)
    expect(h.days).toEqual([])
    expect(h.firstDate).toBeNull()
  })

  const history = { days: [], lastTop: new Map(), firstDate: null }
  const draft = (): WorkoutDraft => ({
    ...newDraft('Push', 0),
    exercises: [
      { name: 'Bench Press', sets: [{ reps: 8, weightKg: 80, saved: true }, { reps: 8, weightKg: 80, saved: true }, { reps: 8, weightKg: 80, saved: false }] },
    ],
  })

  it('folds the saved sets of the open workout in as today, even if it started yesterday', () => {
    const out = withDraftSets(history, { ...draft(), startedAt: NOW - DAY }, TODAY)
    expect(out.days).toEqual([{ date: TODAY, exercise: 'Bench Press', sets: 2 }])
    expect(out.lastTop).toBe(history.lastTop)
    expect(withDraftSets(history, null, TODAY)).toBe(history)
    expect(withDraftSets(history, undefined, TODAY)).toBe(history)
  })
})

describe('topSet and beats', () => {
  it('picks more weight, then more reps', () => {
    expect(topSet([{ reps: 6, weightKg: 80 }, { reps: 5, weightKg: 85 }, { reps: 6, weightKg: 85 }])).toEqual({ reps: 6, weightKg: 85 })
    expect(topSet([])).toBeNull()
  })
  it('beats only with more weight or the same weight and more reps', () => {
    const top = { reps: 6, weightKg: 80 }
    expect(beats({ reps: 6, weightKg: 85 }, top)).toBe(true)
    expect(beats({ reps: 7, weightKg: 80 }, top)).toBe(true)
    expect(beats({ reps: 6, weightKg: 80 }, top)).toBe(false)
    expect(beats({ reps: 9, weightKg: 70 }, top)).toBe(false)
    expect(beats({ reps: 6, weightKg: 80 }, null)).toBe(false)
  })
})

describe('parseMuscleSettings', () => {
  const none = { custom: {}, hidden: [] }
  it('reads corrupt or foreign values as nothing', () => {
    for (const bad of ['', 'nope', '[]', 'null', '{"v":1,"custom":5,"hidden":"chest"}']) expect(parseMuscleSettings(bad)).toEqual(none)
  })
  it('drops only the bad parts', () => {
    const s = parseMuscleSettings(
      JSON.stringify({
        v: 1,
        custom: { 'Cable Y Raise': { primary: ['shoulders', 'nope'], secondary: ['traps'] }, bad: 3, empty: { primary: [], secondary: ['abs'] } },
        hidden: ['calves', 'wings', 'calves', 7],
      }),
    )
    expect(s).toEqual({ custom: { 'cable y raise': { primary: ['shoulders'], secondary: ['traps'] } }, hidden: ['calves'] })
  })
  it('round trips', () => {
    const s = { custom: { 'cable y raise': { primary: ['shoulders'], secondary: [] } }, hidden: ['abs', 'calves'] } as ReturnType<typeof parseMuscleSettings>
    expect(parseMuscleSettings(JSON.stringify({ v: 1, ...s }))).toEqual(s)
  })
  it('cannot reach the prototype through a key', () => {
    const s = parseMuscleSettings('{"v":1,"custom":{"__proto__":{"primary":["chest"],"secondary":[]},"constructor":{"primary":["abs"],"secondary":[]}}}')
    expect(Object.getPrototypeOf(s.custom)).toBe(Object.prototype)
    expect(({} as Record<string, unknown>).primary).toBeUndefined()
    expect(musclesOf('toString', s.custom)).toBeNull()
  })
})

describe('musclesOf and inherited keys', () => {
  it('does not read inherited object properties as a lift', () => {
    expect(musclesOf('constructor', {})).toBeNull()
    expect(musclesOf('__proto__', {})).toBeNull()
  })
})

describe('sessionSteps', () => {
  const bench = (n: number) => [{ name: 'Bench Press', sets: Array.from({ length: n }, () => ({ reps: 8, weightKg: 60 })) }]

  it('one Bench set fills chest only; two also lift triceps and shoulders', () => {
    expect(sessionSteps(bench(1), {})).toMatchObject({ chest: 1, triceps: 0, shoulders: 0 })
    expect(sessionSteps(bench(2), {})).toMatchObject({ chest: 2, triceps: 1, shoulders: 1 })
  })

  it('caps at step 5', () => {
    expect(sessionSteps(bench(12), {}).chest).toBe(5)
  })

  it('reads every region, 0 when untouched', () => {
    const s = sessionSteps([], {})
    expect(REGIONS.every((r) => s[r] === 0)).toBe(true)
  })
})

describe('finishFill', () => {
  const eff = (lifts: [string, number][]) => effectiveByDay(lifts.map(([exercise, sets]) => ({ date: D, exercise, sets })), {}).get(D) ?? {}

  it('fills the muscles this workout took to 2 sets or more today, in REGIONS order', () => {
    const now = eff([['Bench Press', 3], ['Lateral Raise', 2]])
    // Triceps 1.5 and traps 1 stay out.
    expect(finishFill({}, now)).toEqual(['shoulders', 'chest'])
  })

  it('counts what was logged earlier today, but only for muscles this workout trained', () => {
    expect(finishFill(eff([['Lateral Raise', 1]]), eff([['Lateral Raise', 1]]))).toEqual(['shoulders'])
    expect(finishFill(eff([['Squat', 4]]), eff([['Lateral Raise', 1]]))).toEqual([])
  })
})

describe('milestoneLine', () => {
  it('names workouts 1, 10, 25, 50 and 100 only', () => {
    expect(milestoneLine(10, '2026-03-03')).toBe('Workout 10. Since 3 Mar.')
    expect(milestoneLine(100, '2025-12-25')).toBe('Workout 100. Since 25 Dec.')
    expect(milestoneLine(1, '2026-12-07')).toBe('Workout 1.')
    expect(milestoneLine(9, '2026-03-03')).toBeNull()
    expect(milestoneLine(11, '2026-03-03')).toBeNull()
  })
})

describe('liftingSessionsCore', () => {
  const NOW = new Date(2026, 11, 7, 12, 0).getTime()
  const DAY = 86_400_000
  let db: DbAdapter
  beforeEach(async () => {
    db = openMemoryDb()
    await migrate(db, NOW)
  })

  it('counts only entries with sets, from the first day one was logged', async () => {
    expect(await liftingSessionsCore(db)).toEqual({ count: 0, firstDate: null })
    await db.run(`INSERT INTO exercise_entries (local_date, name, kcal, provenance, external_id, logged_at) VALUES (?,?,?,?,?,?)`, ['2026-11-01', 'Run', 300, 'manual', null, NOW - 36 * DAY])
    const bench = [{ name: 'Bench Press', sets: [{ reps: 8, weightKg: 80 }] }]
    await saveWorkoutCore(db, { name: 'Push', minutes: 40, at: NOW - 3 * DAY, exercises: bench }, 80)
    await saveWorkoutCore(db, { name: 'Push', minutes: 40, at: NOW, exercises: bench }, 80)
    expect(await liftingSessionsCore(db)).toEqual({ count: 2, firstDate: '2026-12-04' })
  })
})
