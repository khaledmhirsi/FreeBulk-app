import { beforeEach, describe, expect, it } from 'vitest'
import { migrate, type DbAdapter } from '@nutai/db-adapter'
import { openMemoryDb } from '@nutai/db-adapter/node'
import { addDays, endOfLocalDay } from '../../data/today-core'
import {
  activeDaysInWeek,
  consistencyOf,
  dayOf,
  dayXp,
  earnedXpByDay,
  lenientStreakCore,
  levelFor,
  lifetimeXp,
  loadHistoryCore,
  personalBests,
  proteinStreak,
  questsFor,
  setWaterDayCore,
  showStreak,
  TIERS,
  toggleHabitCore,
  weekdayIndex,
  weekSolid,
  weekStart,
  sumXp,
  XP,
  type History,
  type QuestOptions,
} from './progress-core'
import { DEFAULT_PREFERENCES } from '../../data/preferences-core'
import { dailyQuests, weeklyQuest, type QuestContext } from './quests-core'

let db: DbAdapter

// A Friday.
const TODAY = '2026-11-27'
const at = (date: string, hour: number) => endOfLocalDay(date) - (24 - hour) * 3_600_000 + 1
const OPTS = { creatine: false, today: TODAY, nowMinute: 15 * 60 }
/** XP between two dates, inclusive, read the way the weekly review reads it. */
const xpBetween = (h: History, from: string, to: string, o: QuestOptions) => sumXp(Object.fromEntries(earnedXpByDay(h, o)), from, to)

beforeEach(async () => {
  db = openMemoryDb()
  await migrate(db, at(TODAY, 12))
})

async function goal(type: string, protein: number, effectiveFrom: number, kcal = 2800) {
  await db.run(
    `INSERT INTO goals (effective_from, goal_type, target_kcal, target_raw_kcal, protein_g, fat_g, carbs_g, bmr, tdee)
     VALUES (?, ?, ?, ?, ?, 80, 300, 1800, 2500)`,
    [effectiveFrom, type, kcal, kcal, protein],
  )
}

/** One meal carrying `protein` grams (100 g of a food with that much per 100 g), logged at `hour`. */
async function meal(date: string, protein: number, hour = 13, status = 'complete') {
  const t = at(date, hour)
  const m = await db.run(
    'INSERT INTO meals (logged_at, local_date, meal_slot, analysis_status, created_at) VALUES (?,?,?,?,?)',
    [t, date, 'lunch', status, t],
  )
  await db.run(
    `INSERT INTO log_items (meal_id, matched_food_source, display_name, grams, gram_pathway, portion_source,
                            snap_energy_kcal, snap_protein_g, snap_fat_g, snap_carb_g, logged_at)
     VALUES (?, 'corpus', 'Food', 100, 'x', 'x', 500, ?, 5, 10, ?)`,
    [Number(m.lastInsertRowId), protein, t],
  )
}

const weigh = (date: string) =>
  db.run('INSERT INTO weight_entries (local_date, weight_kg, logged_at) VALUES (?, 80, ?)', [date, at(date, 8)])

describe('loadHistoryCore', () => {
  it('builds a day from every table, and ignores pending scans', async () => {
    await goal('gain', 150, at(addDays(TODAY, -30), 9))
    await meal(TODAY, 35, 9)
    await meal(TODAY, 20, 13)
    await meal(TODAY, 99, 14, 'analyzing')
    await weigh(TODAY)
    await db.run("INSERT INTO water_entries (local_date, ml, logged_at) VALUES (?, 250, 1), (?, 250, 2)", [TODAY, TODAY])
    await db.run("INSERT INTO exercise_entries (local_date, name, kcal, provenance, logged_at) VALUES (?, 'Lift', 300, 'manual', 1)", [TODAY])
    expect(await toggleHabitCore(db, TODAY, 'creatine', 1)).toBe(true)

    const d = dayOf(await loadHistoryCore(db), TODAY)
    expect(d).toMatchObject({
      meals: 2,
      protein_g: 55,
      maxMealProtein_g: 35,
      weighed: true,
      exercised: true,
      water_ml: 500,
      habits: ['creatine'],
      goalType: 'gain',
      proteinTarget_g: 150,
    })
    expect(d.kcal).toBe(1000)
  })

  it('reads an old day against the goal that was in force then', async () => {
    await goal('lose', 120, at(addDays(TODAY, -30), 9))
    await goal('gain', 160, at(addDays(TODAY, -2), 9))
    await meal(addDays(TODAY, -10), 125)
    await meal(TODAY, 125)
    const h = await loadHistoryCore(db)
    expect(dayOf(h, addDays(TODAY, -10)).proteinTarget_g).toBe(120)
    expect(dayOf(h, TODAY).proteinTarget_g).toBe(160)
    // A day with nothing logged still knows its target, so today's quests can render at 0.
    expect(dayOf(h, addDays(TODAY, -5))).toMatchObject({ meals: 0, proteinTarget_g: 120 })
  })

  it('two taps handled together are on then off, not an error', async () => {
    // The phone's adapter runs one transaction at a time (expo-adapter.ts); the Node one does not queue, so this does.
    let queue: Promise<unknown> = Promise.resolve()
    const phone: DbAdapter = {
      ...db,
      all: (q, p) => db.all(q, p),
      get: (q, p) => db.get(q, p),
      run: (q, p) => db.run(q, p),
      exec: (q) => db.exec(q),
      close: () => db.close(),
      transaction: (fn) => {
        const run = queue.then(() => db.transaction(fn))
        queue = run.catch(() => undefined)
        return run
      },
    }
    const taps = await Promise.allSettled([toggleHabitCore(phone, TODAY, 'creatine', 1), toggleHabitCore(phone, TODAY, 'creatine', 2)])
    expect(taps).toEqual([{ status: 'fulfilled', value: true }, { status: 'fulfilled', value: false }])
    expect(await db.all('SELECT habit FROM habit_entries')).toEqual([])
  })

  it('toggles a habit off again with a second tap', async () => {
    await toggleHabitCore(db, TODAY, 'creatine', 1)
    expect(await toggleHabitCore(db, TODAY, 'creatine', 2)).toBe(false)
    expect((await loadHistoryCore(db)).days.size).toBe(0)
  })
})

describe('consistency', () => {
  it('a starting weight saved with the plan is not a log: deleting the only meal leaves the day inactive', async () => {
    // Onboarding writes the goal and the starting weight in one transaction, at the same instant.
    const t = at(TODAY, 8)
    await goal('gain', 150, t)
    await db.run('INSERT INTO weight_entries (local_date, weight_kg, logged_at) VALUES (?, 80, ?)', [TODAY, t])
    await meal(TODAY, 30)
    expect(activeDaysInWeek(await loadHistoryCore(db), TODAY)).toBe(1)

    await db.run('DELETE FROM log_items')
    await db.run('DELETE FROM meals')
    const h = await loadHistoryCore(db)
    expect(activeDaysInWeek(h, TODAY)).toBe(0)
    expect(weeklyQuest(activeDaysInWeek(h, TODAY)).count).toBe(0)
    expect(consistencyOf(h, TODAY)).toMatchObject({ activeToday: false, totalActiveDays: 0, activeLast7: 0 })

    // A real weigh-in later that day replaces the row and does count.
    await db.run('INSERT OR REPLACE INTO weight_entries (local_date, weight_kg, logged_at) VALUES (?, 80.4, ?)', [TODAY, at(TODAY, 18)])
    expect(dayOf(await loadHistoryCore(db), TODAY).weighed).toBe(true)
  })
  it('counts any log as an active day, not only meals', async () => {
    await weigh(addDays(TODAY, -1))
    await toggleHabitCore(db, addDays(TODAY, -2), 'creatine', 1)
    await meal(TODAY, 10)
    const c = consistencyOf(await loadHistoryCore(db), TODAY)
    expect(c.activeLast7).toBe(3)
    expect(c.last7).toEqual([false, false, false, false, true, true, true])
    expect(c.totalActiveDays).toBe(3)
  })

  it('keeps a run through rest days where the old streak fell to zero', async () => {
    // Logged Mon to Thu last week, took the weekend off, nothing yet today.
    for (const back of [10, 9, 8, 7, 4, 3]) await meal(addDays(TODAY, -back), 10)
    const h = await loadHistoryCore(db)
    const c = consistencyOf(h, TODAY)
    expect(c.run).toBe(6)
    expect(c.bestRun).toBe(6)
    expect(c.activeLast7).toBe(2)
  })

  it('ends a run only after more than two quiet days, and keeps the best', async () => {
    for (const back of [20, 19, 18, 17, 16]) await meal(addDays(TODAY, -back), 10)
    await meal(addDays(TODAY, -4), 10)
    let c = consistencyOf(await loadHistoryCore(db), TODAY)
    // Three quiet days since the last log: the run is over, but nothing else moved.
    expect(c.run).toBe(0)
    expect(c.bestRun).toBe(5)
    expect(c.totalActiveDays).toBe(6)

    await meal(TODAY, 10)
    c = consistencyOf(await loadHistoryCore(db), TODAY)
    expect(c.run).toBe(1)
    expect(c.bestRun).toBe(5)
  })

  it('builds a 12-week strip ending today', async () => {
    await goal('gain', 100, at(addDays(TODAY, -90), 9))
    await meal(TODAY, 100)
    await meal(addDays(TODAY, -83), 10)
    await meal(addDays(TODAY, -84), 10)
    const { heat } = consistencyOf(await loadHistoryCore(db), TODAY)
    expect(heat).toHaveLength(12)
    expect(heat.every((w) => w.length === 7)).toBe(true)
    expect(heat[11]![6]).toBe(2)
    expect(heat[0]![0]).toBe(1)
    expect(heat.flat().filter((v) => v > 0)).toHaveLength(2)
  })

  it('lenientStreakCore keeps the Streak shape for the call sites that switch', async () => {
    for (const back of [4, 3, 0]) await meal(addDays(TODAY, -back), 10)
    await weigh(addDays(TODAY, -1))
    expect(await lenientStreakCore(db, TODAY)).toEqual({
      days: 4,
      loggedToday: true,
      activeLast7: 4,
      totalActiveDays: 4,
      bestRun: 4,
    })
  })

  it('weeks start on Monday', async () => {
    expect(weekStart(TODAY)).toBe('2026-11-23')
    expect(weekStart('2026-11-23')).toBe('2026-11-23')
    expect(weekStart('2026-11-29')).toBe('2026-11-23')
    await meal('2026-11-22', 10)
    await meal('2026-11-23', 10)
    await meal(TODAY, 10)
    expect(activeDaysInWeek(await loadHistoryCore(db), TODAY)).toBe(2)
  })
})

describe('personal bests', () => {
  it('finds the most protein-target days inside any 7 days', async () => {
    await goal('gain', 100, at(addDays(TODAY, -60), 9))
    for (const back of [30, 29, 27, 25, 24]) await meal(addDays(TODAY, -back), 100)
    for (const back of [10, 2]) await meal(addDays(TODAY, -back), 100)
    await meal(addDays(TODAY, -1), 40)
    const b = personalBests(await loadHistoryCore(db), TODAY)
    expect(b.bestProteinWeek).toBe(5)
    expect(b.bestRun).toBe(5)
  })
})

describe('XP and level', () => {
  it('pays for meals, the protein target, a weigh-in and a full set of quests, never for calories', async () => {
    await goal('gain', 100, at(addDays(TODAY, -5), 9), 2800)
    const h0 = await loadHistoryCore(db)
    expect(dayXp(h0, TODAY, OPTS)).toBe(0)

    await meal(TODAY, 60, 9)
    const h1 = await loadHistoryCore(db)
    expect(dayXp(h1, TODAY, OPTS)).toBe(XP.meal)

    await meal(TODAY, 45, 13)
    await weigh(TODAY)
    const h2 = await loadHistoryCore(db)
    const quests = questsFor(h2, TODAY, OPTS)
    const base = 2 * XP.meal + XP.proteinTarget + XP.weighIn
    expect(dayXp(h2, TODAY, OPTS)).toBe(base + (quests.every((q) => q.done) ? XP.dailyQuests : 0))
    // 1,000 kcal against a 2,800 target changed nothing above.
  })

  it('caps meal XP per day', async () => {
    for (let i = 0; i < 7; i++) await meal(addDays(TODAY, -1), 1, 8 + i)
    const h = await loadHistoryCore(db)
    const d = addDays(TODAY, -1)
    const quests = questsFor(h, d, OPTS)
    expect(dayXp(h, d, OPTS)).toBe(XP.mealsPerDay * XP.meal + (quests.every((q) => q.done) ? XP.dailyQuests : 0))
  })

  it('adds the weekly quest once a Monday-to-Sunday week has 5 active days', async () => {
    for (const d of ['2026-11-16', '2026-11-17', '2026-11-18', '2026-11-19']) await weigh(d)
    const four = xpBetween(await loadHistoryCore(db), '2026-11-16', TODAY, OPTS)
    await weigh('2026-11-20')
    const five = xpBetween(await loadHistoryCore(db), '2026-11-16', TODAY, OPTS)
    // Monday's weigh-in already paid the week's weigh-in XP, so Friday adds the quest alone.
    expect(four).toBe(XP.weighIn)
    expect(five - four).toBe(XP.weeklyQuest)
  })

  it('pays weigh-in XP once per week, however often you weigh', async () => {
    // Mon to Fri of last week, then Monday of this week.
    for (const d of ['2026-11-16', '2026-11-17', '2026-11-18', '2026-11-19', '2026-11-20', '2026-11-23']) await weigh(d)
    const h = await loadHistoryCore(db)
    const paid = (d: string) => dayXp(h, d, { ...OPTS, creatine: false }) >= XP.weighIn
    expect(['2026-11-16', '2026-11-17', '2026-11-20', '2026-11-23'].map(paid)).toEqual([true, false, false, true])
    expect(xpBetween(h, '2026-11-16', '2026-11-22', OPTS)).toBe(XP.weighIn + XP.weeklyQuest)
  })

  it('counts a weekly quest finished inside the window even when its Monday is before it', async () => {
    for (const d of ['2026-11-16', '2026-11-17', '2026-11-18', '2026-11-19', '2026-11-20']) await meal(d, 1)
    const h = await loadHistoryCore(db)
    const days = (from: string, n: number) =>
      Array.from({ length: n }, (_, i) => dayXp(h, addDays(from, i), OPTS)).reduce((a, b) => a + b, 0)
    // Wed to Tue: the quest was finished on Friday the 20th.
    expect(xpBetween(h, '2026-11-18', '2026-11-24', OPTS) - days('2026-11-18', 7)).toBe(XP.weeklyQuest)
    // Mon to Thu: not finished yet. Sat onwards: already paid.
    expect(xpBetween(h, '2026-11-16', '2026-11-19', OPTS) - days('2026-11-16', 4)).toBe(0)
    expect(xpBetween(h, '2026-11-21', TODAY, OPTS)).toBe(0)
  })

  it('judges a past day as it ended, whatever the creatine setting is now', async () => {
    await goal('gain', 100, at(addDays(TODAY, -40), 9))
    for (let back = 1; back <= 14; back++) {
      for (const hour of [9, 13, 19]) await meal(addDays(TODAY, -back), 40, hour)
    }
    await toggleHabitCore(db, addDays(TODAY, -3), 'creatine', 1)
    const h = await loadHistoryCore(db)
    for (let back = 1; back <= 14; back++) {
      const d = addDays(TODAY, -back)
      expect(dayXp(h, d, { ...OPTS, creatine: true }), d).toBe(dayXp(h, d, OPTS))
    }
    // Only the day it was ticked can have had the creatine quest.
    const withCreatine = Array.from({ length: 14 }, (_, i) => addDays(TODAY, -i - 1)).filter((d) =>
      questsFor(h, d, { ...OPTS, creatine: true }).some((q) => q.id === 'creatine'),
    )
    expect(withCreatine.every((d) => d === addDays(TODAY, -3))).toBe(true)
  })

  it('does not pay a past day 30 XP at midnight for dropping the creatine quest it had and left undone', async () => {
    await goal('gain', 100, at(addDays(TODAY, -40), 9))
    const empty = await loadHistoryCore(db)
    let d = TODAY
    while (!questsFor(empty, d, { ...OPTS, today: d, creatine: true }).some((q) => q.id === 'creatine')) d = addDays(d, 1)
    for (const hour of [9, 13, 19]) await meal(d, 40, hour)
    await weigh(d)
    const h = await loadHistoryCore(db)
    const asToday = dayXp(h, d, { ...OPTS, today: d, creatine: true })
    // The next day: the same stored state (tracking was on that day) judges it the same.
    const tomorrow = { ...OPTS, today: addDays(d, 1), creatine: true, creatineDays: new Set([d]) }
    expect(dayXp(h, d, tomorrow)).toBe(asToday)
  })

  const life = async (o: typeof OPTS, shown: Record<string, number>, lessonsDone: Record<string, string> = {}) =>
    lifetimeXp(await loadHistoryCore(db), { ...o, lessonsDone, shown })

  it('mints no XP from turning creatine tracking on and off', async () => {
    await goal('gain', 100, at(addDays(TODAY, -40), 9))
    const empty = await loadHistoryCore(db)
    // A day whose three quests include creatine once tracking is on.
    let d = TODAY
    while (!questsFor(empty, d, { ...OPTS, today: d, creatine: true }).some((q) => q.id === 'creatine')) d = addDays(d, 1)
    const o = { ...OPTS, today: d }
    for (const hour of [9, 13, 19]) await meal(d, 40, hour)
    await weigh(d)
    const h = await loadHistoryCore(db)
    // Turning it on really does lower what the day earns: the quest set is no longer all done.
    expect(dayXp(h, d, { ...o, creatine: true })).toBeLessThan(dayXp(h, d, o))

    const first = await life(o, {})
    let shown = first.byDay
    for (let i = 0; i < 10; i++) {
      shown = (await life({ ...o, creatine: true }, shown)).byDay
      shown = (await life(o, shown)).byDay
    }
    expect((await life(o, shown)).xp).toBe(first.xp)
  })

  it('pays a log, its undo and the same log again once', async () => {
    await meal(TODAY, 10)
    const once = await life(OPTS, {})
    await db.run('DELETE FROM log_items')
    await db.run('DELETE FROM meals')
    const undone = await life(OPTS, once.byDay)
    expect(undone.xp).toBe(once.xp)
    await meal(TODAY, 10)
    expect((await life(OPTS, undone.byDay)).xp).toBe(once.xp)
  })

  it('never goes down after a meal from last week is deleted, and later XP shows one for one', async () => {
    await meal(addDays(TODAY, -7), 10)
    const before = await life(OPTS, {}, { 'protein-per-day': addDays(TODAY, -7), creatine: addDays(TODAY, -6) })
    expect(before.xp).toBe(XP.meal + 2 * XP.lesson)

    await db.run('DELETE FROM log_items')
    await db.run('DELETE FROM meals')
    const after = await life(OPTS, before.byDay, { 'protein-per-day': addDays(TODAY, -7), creatine: addDays(TODAY, -6) })
    expect(after.xp).toBe(before.xp)

    await meal(TODAY, 10)
    const h = await loadHistoryCore(db)
    const next = await life(OPTS, after.byDay, { 'protein-per-day': addDays(TODAY, -7), creatine: addDays(TODAY, -6) })
    expect(next.xp).toBe(before.xp + dayXp(h, TODAY, OPTS))
  })

  it('keeps a total stored before XP was kept per day, dated to today', async () => {
    await meal(TODAY, 10)
    const r = lifetimeXp(await loadHistoryCore(db), { ...OPTS, lessonsDone: {}, shown: {}, legacyXp: 500 })
    expect(r.xp).toBe(500)
    expect(r.byDay[TODAY]).toBe(500)
    // Once days are kept, the old total is not added again.
    expect(lifetimeXp(await loadHistoryCore(db), { ...OPTS, lessonsDone: {}, shown: r.byDay, legacyXp: 500 }).xp).toBe(500)
  })

  it('maps XP onto named tiers', () => {
    expect(levelFor(0)).toMatchObject({ level: 1, name: 'Warm-Up', progress: 0, nextXp: 100 })
    expect(levelFor(99).level).toBe(1)
    expect(levelFor(100)).toMatchObject({ level: 2, name: 'First Rep', floorXp: 100 })
    expect(levelFor(200).progress).toBeCloseTo(0.5)
    const top = levelFor(1_000_000)
    expect(top).toMatchObject({ level: TIERS.length, nextXp: null, progress: 1 })
    const xs = TIERS.map((t) => t.xp)
    expect(xs).toEqual([...xs].sort((a, b) => a - b))
  })
})

describe('daily quests', () => {
  const ctx: QuestContext = { creatine: false, weighedRecently: false }

  it('always gives three, starting with the smallest step, and is stable for a date', async () => {
    await goal('gain', 150, at(addDays(TODAY, -40), 9))
    const h = await loadHistoryCore(db)
    for (let i = 0; i < 30; i++) {
      const day = dayOf(h, addDays(TODAY, -i))
      const q = dailyQuests(day, ctx)
      expect(q).toHaveLength(3)
      expect(q[0]!.id).toBe('first-meal')
      expect(new Set(q.map((x) => x.id)).size).toBe(3)
      expect(dailyQuests(day, ctx)).toEqual(q)
    }
  })

  it('rotates through the pool across days', async () => {
    const h = await loadHistoryCore(db)
    const seen = new Set<string>()
    for (let i = 0; i < 14; i++) for (const q of dailyQuests(dayOf(h, addDays(TODAY, -i)), ctx)) seen.add(q.id)
    // No goal, no creatine: everything else turns up within two weeks.
    expect([...seen].sort()).toEqual(['first-meal', 'protein-30', 'three-meals', 'weigh-in'])
  })

  it('only offers what can still be done today', async () => {
    const h = await loadHistoryCore(db)
    const closed: QuestContext = { creatine: false, weighedRecently: true }
    for (let i = 0; i < 14; i++) {
      const ids = dailyQuests(dayOf(h, addDays(TODAY, -i)), closed).map((q) => q.id)
      expect(ids).toHaveLength(3)
      expect(ids).not.toContain('weigh-in')
      expect(ids).not.toContain('creatine')
      // No goal row yet, so no target to hit.
      expect(ids).not.toContain('protein-target')
    }
  })

  it('offers the weigh-in at most weekly and creatine only after opt-in', async () => {
    await weigh(addDays(TODAY, -3))
    const h = await loadHistoryCore(db)
    for (let i = 0; i < 3; i++) {
      expect(questsFor(h, addDays(TODAY, -i), OPTS).map((q) => q.id)).not.toContain('weigh-in')
    }
    const withCreatine = new Set<string>()
    for (let i = 0; i < 14; i++) {
      const date = addDays(TODAY, -i)
      for (const q of questsFor(h, date, { ...OPTS, today: date, creatine: true })) withCreatine.add(q.id)
    }
    expect(withCreatine).toContain('creatine')
  })

  it('keeps the same three quests all day, whatever the time', async () => {
    await goal('gain', 150, at(addDays(TODAY, -40), 9))
    const h = await loadHistoryCore(db)
    for (let i = 0; i < 14; i++) {
      const date = addDays(TODAY, i)
      const morning = { ...OPTS, today: date, nowMinute: 8 * 60 }
      const evening = { ...OPTS, today: date, nowMinute: 20 * 60 }
      expect(questsFor(h, date, evening).map((q) => q.id), date).toEqual(questsFor(h, date, morning).map((q) => q.id))
    }
  })

  it('derives completion and progress from the log', async () => {
    await goal('gain', 100, at(addDays(TODAY, -40), 9))
    await meal(TODAY, 22, 9)
    let h = await loadHistoryCore(db)
    const all = (hh: typeof h) =>
      new Map(
        Array.from({ length: 12 }, (_, i) => dailyQuests({ ...dayOf(hh, TODAY), date: addDays(TODAY, i) }, { ...ctx, creatine: true }))
          .flat()
          .map((q) => [q.id, q]),
      )
    let q = all(h)
    expect(q.get('first-meal')).toMatchObject({ done: true })
    expect(q.get('protein-30')).toMatchObject({ done: false, detail: '22 of 30 g' })
    expect(q.get('protein-target')).toMatchObject({ done: false, detail: '22 of 100 g', progress: 0.22 })
    expect(q.get('three-meals')).toMatchObject({ done: false, detail: '1 of 3' })
    expect(q.get('creatine')).toMatchObject({ done: false })

    await meal(TODAY, 40, 13)
    await meal(TODAY, 37.6, 19)
    await weigh(TODAY)
    await toggleHabitCore(db, TODAY, 'creatine', 1)
    h = await loadHistoryCore(db)
    q = all(h)
    for (const id of ['protein-30', 'three-meals', 'weigh-in', 'creatine'] as const) {
      expect(q.get(id), id).toMatchObject({ done: true })
    }
    // 99.6 g shows as 100 of 100 g, so it counts.
    expect(q.get('protein-target')).toMatchObject({ done: true, detail: '100 of 100 g' })
  })

  it('weekly quest: log 5 days this week', () => {
    expect(weeklyQuest(3)).toEqual({ title: 'Log 5 days this week', count: 3, goal: 5, done: false })
    expect(weeklyQuest(6)).toMatchObject({ count: 5, done: true })
  })
})

describe('setWaterDayCore', () => {
  const total = async (date: string) => dayOf(await loadHistoryCore(db), date).water_ml

  it('replaces the day\'s entries with one total and leaves other days alone', async () => {
    const yesterday = addDays(TODAY, -1)
    await db.run('INSERT INTO water_entries (local_date, ml, logged_at) VALUES (?, 250, 1), (?, 250, 2), (?, 400, 3)', [TODAY, TODAY, yesterday])
    await setWaterDayCore(db, TODAY, 1249.6, 4)
    expect(await db.all('SELECT ml FROM water_entries WHERE local_date = ?', [TODAY])).toEqual([{ ml: 1250 }])
    expect(await total(yesterday)).toBe(400)
  })

  it('leaves no row at zero', async () => {
    await setWaterDayCore(db, TODAY, 500, 1)
    await setWaterDayCore(db, TODAY, 0, 2)
    expect(await db.all('SELECT ml FROM water_entries')).toEqual([])
  })
})

describe('protein streak and this week', () => {
  // Days given as date -> protein grams against a 150 g target; null target = no goal that day.
  const hist = (days: Record<string, number>, target: number | null = 150): History => ({
    goals: [],
    days: new Map(
      Object.entries(days).map(([date, protein_g]) => [
        date,
        { ...dayOf({ days: new Map(), goals: [] }, date), meals: 1, protein_g, proteinTarget_g: target },
      ]),
    ),
  })

  it('counts the days before today when today is not yet reached', () => {
    const h = hist({ '2026-11-24': 150, '2026-11-25': 160, '2026-11-26': 150, [TODAY]: 40 })
    expect(proteinStreak(h, TODAY)).toBe(3)
  })

  it('adds today once it is reached', () => {
    const h = hist({ '2026-11-24': 150, '2026-11-25': 160, '2026-11-26': 150, [TODAY]: 150 })
    expect(proteinStreak(h, TODAY)).toBe(4)
  })

  it('is 0 after a missed day with meals logged', () => {
    const h = hist({ '2026-11-25': 150, '2026-11-26': 60, [TODAY]: 40 })
    expect(proteinStreak(h, TODAY)).toBe(0)
  })

  it('stops at a day with nothing logged', () => {
    expect(proteinStreak(hist({ '2026-11-26': 150 }), TODAY)).toBe(1)
  })

  it('counts a day with no goal as a miss', () => {
    expect(proteinStreak(hist({ '2026-11-26': 150 }, null), TODAY)).toBe(0)
  })

  it('weekSolid marks the reached days of this week, Monday first', () => {
    // 2026-12-02 is a Wednesday.
    const h = hist({ '2026-11-30': 150, '2026-12-01': 50, '2026-12-02': 150, '2026-12-03': 150 })
    expect(weekSolid(h, '2026-12-02')).toEqual([true, false, true, false, false, false, false])
  })

  it('weekdayIndex counts from Monday, the WeekDots order', () => {
    expect(weekdayIndex('2026-11-30')).toBe(0)
    expect(weekdayIndex('2026-12-02')).toBe(2)
    expect(weekdayIndex('2026-12-06')).toBe(6)
  })

  it('showStreak follows the preference', () => {
    expect(showStreak({ ...DEFAULT_PREFERENCES, streakEnabled: false })).toBe(false)
    expect(showStreak({ ...DEFAULT_PREFERENCES, streakEnabled: true })).toBe(true)
  })
})
