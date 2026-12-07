import type { DbAdapter } from '@nutai/db-adapter'
import type { Goal } from '@nutai/goals'
import type { Preferences } from '../../data/preferences-core'
import { addDays, endOfLocalDay, type Streak } from '../../data/today-core'
import {
  allQuestsDone,
  dailyQuests,
  dayNumber,
  proteinTargetReached,
  WEEKLY_QUEST_DAYS,
  type QuestContext,
} from './quests-core'

/**
 * The progress engine. Pure TypeScript, no React Native imports.
 *
 * Nothing here is stored: active days, consistency, XP, level and personal bests
 * are all DERIVED from the tables the log already writes (meals, log_items,
 * weight_entries, exercise_entries, water_entries, habit_entries, goals), so
 * progress can never drift from the diary. The stored numbers are the XP shown
 * last and the XP kept after a drop (see `lifetimeXp`), so deleting a meal
 * never takes XP away.
 *
 * No shame, by construction: any log makes a day active, calories are never a
 * condition for anything, and no counter falls back to zero after a quiet day.
 */

// ---------------------------------------------------------------------------
// Day facts
// ---------------------------------------------------------------------------

export interface DayFact {
  date: string
  /** Logged meals (complete or manual). Pending scans do not count. */
  meals: number
  kcal: number
  protein_g: number
  /** The most protein in any single meal that day. */
  maxMealProtein_g: number
  weighed: boolean
  exercised: boolean
  water_ml: number
  habits: string[]
  /** From the goal row in force that day, so an old day is never re-judged against a newer target. */
  goalType: Goal | null
  proteinTarget_g: number | null
  /** The BASE target, for averages only; a per-day comparison uses `trainingDayCore(h, date).adjustedKcal`. */
  kcalTarget: number | null
}

interface GoalRow {
  effective_from: number
  goal_type: string
  target_kcal: number
  protein_g: number
}

export interface History {
  /** Only days with at least one fact. Use `dayOf` to read any date. */
  days: Map<string, DayFact>
  goals: GoalRow[]
}

function blankDay(date: string, goals: readonly GoalRow[]): DayFact {
  const at = endOfLocalDay(date)
  let goal: GoalRow | null = null
  for (const g of goals) if (g.effective_from <= at) goal = g
  return {
    date,
    meals: 0,
    kcal: 0,
    protein_g: 0,
    maxMealProtein_g: 0,
    weighed: false,
    exercised: false,
    water_ml: 0,
    habits: [],
    goalType: (goal?.goal_type as Goal | undefined) ?? null,
    proteinTarget_g: goal?.protein_g ?? null,
    kcalTarget: goal?.target_kcal ?? null,
  }
}

/** Any date, logged or not. */
export function dayOf(history: History, date: string): DayFact {
  return history.days.get(date) ?? blankDay(date, history.goals)
}

/** Every day that has anything logged, read in six grouped queries. */
export async function loadHistoryCore(h: DbAdapter): Promise<History> {
  const goals = await h.all<GoalRow>(
    'SELECT effective_from, goal_type, target_kcal, protein_g FROM goals ORDER BY effective_from ASC, id ASC',
  )
  const days = new Map<string, DayFact>()
  const day = (date: string): DayFact => {
    let d = days.get(date)
    if (!d) days.set(date, (d = blankDay(date, goals)))
    return d
  }

  // LEFT JOIN: a meal with no items yet is still a day the user showed up.
  const meals = await h.all<{ local_date: string; kcal: number | null; p: number | null }>(
    `SELECT m.local_date,
            SUM(li.snap_energy_kcal * li.grams / 100.0 * m.portion_eaten_fraction) AS kcal,
            SUM(li.snap_protein_g   * li.grams / 100.0 * m.portion_eaten_fraction) AS p
     FROM meals m
     LEFT JOIN log_items li ON li.meal_id = m.id
     WHERE m.analysis_status IN ('complete','manual')
     GROUP BY m.id
     ORDER BY m.logged_at ASC`,
  )
  for (const m of meals) {
    const d = day(m.local_date)
    d.meals++
    d.kcal += m.kcal ?? 0
    d.protein_g += m.p ?? 0
    d.maxMealProtein_g = Math.max(d.maxMealProtein_g, m.p ?? 0)
  }

  // Onboarding saves the starting weight with the plan, at the plan's own instant. That is a setting, not a
  // weigh-in: counting it kept a day active after its only real log was deleted.
  for (const r of await h.all<{ local_date: string }>(
    'SELECT local_date FROM weight_entries WHERE logged_at NOT IN (SELECT effective_from FROM goals)',
  )) {
    day(r.local_date).weighed = true
  }
  for (const r of await h.all<{ local_date: string }>('SELECT DISTINCT local_date FROM exercise_entries')) {
    day(r.local_date).exercised = true
  }
  for (const r of await h.all<{ local_date: string; ml: number }>(
    'SELECT local_date, SUM(ml) AS ml FROM water_entries GROUP BY local_date',
  )) {
    day(r.local_date).water_ml = r.ml
  }
  for (const r of await h.all<{ local_date: string; habit: string }>('SELECT local_date, habit FROM habit_entries')) {
    day(r.local_date).habits.push(r.habit)
  }
  // A day whose only entry was undone (water removed back to 0) is not kept as a fact.
  for (const [date, d] of days) if (!isActive(d)) days.delete(date)
  return { days, goals }
}

/**
 * One tap on, one tap off. Returns whether the habit is now done for that day.
 * One transaction: two taps handled together run one after the other (on, then off). Outside one,
 * both found nothing to delete and the second insert failed on the primary key.
 */
export async function toggleHabitCore(h: DbAdapter, date: string, habit: string, now: number): Promise<boolean> {
  return h.transaction(async (tx) => {
    const removed = await tx.run('DELETE FROM habit_entries WHERE local_date = ? AND habit = ?', [date, habit])
    if (removed.changes > 0) return false
    await tx.run('INSERT INTO habit_entries (local_date, habit, done_at) VALUES (?,?,?)', [date, habit, now])
    return true
  })
}

/** The day's water as one total: its entries are replaced by a single row, or by none at zero. */
export async function setWaterDayCore(h: DbAdapter, date: string, totalMl: number, now: number): Promise<void> {
  await h.transaction(async (tx) => {
    await tx.run('DELETE FROM water_entries WHERE local_date = ?', [date])
    if (totalMl > 0) await tx.run('INSERT INTO water_entries (local_date, ml, logged_at) VALUES (?,?,?)', [date, Math.round(totalMl), now])
  })
}

// ---------------------------------------------------------------------------
// Active days and consistency
// ---------------------------------------------------------------------------

/** Any log counts: a meal, a weigh-in, a workout, a glass of water, a habit tick. */
export function isActive(d: DayFact): boolean {
  return d.meals > 0 || d.weighed || d.exercised || d.water_ml > 0 || d.habits.length > 0
}

/** Up to this many quiet days in a row sit inside a run without ending it (a weekend off is not a break). */
export const REST_DAYS = 2
export const HEAT_WEEKS = 12

export interface Consistency {
  /** Active days among the 7 ending today. The headline: it slides, it never resets. */
  activeLast7: number
  /** The same 7 days, oldest first. */
  last7: boolean[]
  activeToday: boolean
  /** Lifetime count of days with a log. Deleting a day's only entry lowers it by one; a quiet day never does. */
  totalActiveDays: number
  /** Active days in the current run. Rest days (up to REST_DAYS in a row) and an unfinished today do not end it. */
  run: number
  bestRun: number
  /** 12 weeks of 7 days, oldest first, ending today. 0 nothing logged, 1 active, 2 protein target reached. */
  heat: number[][]
}

export function consistencyOf(history: History, today: string): Consistency {
  const active = [...history.days.keys()].filter((d) => d <= today).sort()
  const cell = (date: string): number => {
    const d = history.days.get(date)
    return d ? (proteinTargetReached(d) ? 2 : 1) : 0
  }

  let run = 0
  let bestRun = 0
  let prev: number | null = null
  for (const date of active) {
    const n = dayNumber(date)
    run = prev != null && n - prev - 1 <= REST_DAYS ? run + 1 : 1
    bestRun = Math.max(bestRun, run)
    prev = n
  }
  // Today is not over, so it is not counted as a rest day yet.
  const quietSince = prev == null ? Infinity : Math.max(0, dayNumber(today) - prev - 1)
  if (quietSince > REST_DAYS) run = 0

  const last7 = Array.from({ length: 7 }, (_, i) => history.days.has(addDays(today, i - 6)))
  const heat = Array.from({ length: HEAT_WEEKS }, (_, w) =>
    Array.from({ length: 7 }, (_, i) => cell(addDays(today, (w - HEAT_WEEKS + 1) * 7 + i - 6))),
  )
  return {
    activeLast7: last7.filter(Boolean).length,
    last7,
    activeToday: history.days.has(today),
    totalActiveDays: active.length,
    run,
    bestRun,
    heat,
  }
}

/**
 * The streak, lenient: one missed day does not reset it. `Streak` shape
 * (today-core.ts): `days` is the
 * lenient run, and `activeLast7` is the number to show ("5 of last 7").
 */
export async function lenientStreakCore(
  h: DbAdapter,
  today: string,
): Promise<Streak & Pick<Consistency, 'activeLast7' | 'totalActiveDays' | 'bestRun'>> {
  return lenientStreak(await loadHistoryCore(h), today)
}

/** The same, from a history already read (`loadToday` shares one read with the game cards). */
export function lenientStreak(history: History, today: string): Streak & Pick<Consistency, 'activeLast7' | 'totalActiveDays' | 'bestRun'> {
  const c = consistencyOf(history, today)
  return {
    days: c.run,
    loggedToday: (history.days.get(today)?.meals ?? 0) > 0,
    activeLast7: c.activeLast7,
    totalActiveDays: c.totalActiveDays,
    bestRun: c.bestRun,
  }
}

/** 0 for Monday to 6 for Sunday: the WeekDots order. 1970-01-05 (day 4) was a Monday. */
export const weekdayIndex = (date: string): number => (dayNumber(date) + 3) % 7

/** Monday of the week `date` falls in. */
export function weekStart(date: string): string {
  return addDays(date, -weekdayIndex(date))
}

/** Consecutive days with the protein target reached, counted back from yesterday, plus today if it is reached already. */
export function proteinStreak(history: History, today: string): number {
  let n = 0
  for (let d = addDays(today, -1); proteinTargetReached(dayOf(history, d)); d = addDays(d, -1)) n++
  return proteinTargetReached(dayOf(history, today)) ? n + 1 : n
}

/** Monday to Sunday of today's week: protein target reached. Future days are false. */
export function weekSolid(history: History, today: string): boolean[] {
  const monday = weekStart(today)
  return Array.from({ length: 7 }, (_, i) => {
    const d = addDays(monday, i)
    return d <= today && proteinTargetReached(dayOf(history, d))
  })
}

export const showStreak = (prefs: Preferences): boolean => prefs.streakEnabled

export function activeDaysInWeek(history: History, date: string): number {
  const monday = weekStart(date)
  let n = 0
  for (let i = 0; i < 7; i++) if (history.days.has(addDays(monday, i))) n++
  return n
}

// ---------------------------------------------------------------------------
// Personal bests
// ---------------------------------------------------------------------------

export interface PersonalBests {
  /** Longest run of active days, rest days allowed. */
  bestRun: number
  /** Most protein-target days inside any 7 consecutive days. */
  bestProteinWeek: number
}

export function personalBests(history: History, today: string): PersonalBests {
  const hits = [...history.days.values()].filter(proteinTargetReached).map((d) => dayNumber(d.date)).sort((a, b) => a - b)
  let best = 0
  let start = 0
  for (let end = 0; end < hits.length; end++) {
    while (hits[end]! - hits[start]! > 6) start++
    best = Math.max(best, end - start + 1)
  }
  return { bestRun: consistencyOf(history, today).bestRun, bestProteinWeek: best }
}

// ---------------------------------------------------------------------------
// Quests for a day, XP, level
// ---------------------------------------------------------------------------

export interface QuestOptions {
  creatine: boolean
  today: string
  /** Days that were judged as today with creatine tracking on (stored by game.ts): their state as they ended. */
  creatineDays?: ReadonlySet<string>
}

export function questContext(history: History, date: string, o: QuestOptions): QuestContext {
  let weighedRecently = false
  for (let i = 1; i <= 6; i++) if (history.days.get(addDays(date, -i))?.weighed) weighedRecently = true
  return {
    // Today follows the setting. A past day is judged as it ended: turning creatine
    // tracking on or off later must not change which quests an old day had.
    // Tracking on that day (stored) keeps an unticked quest, so midnight cannot drop it and pay the day 30 XP.
    creatine:
      date === o.today
        ? o.creatine
        : (o.creatineDays?.has(date) ?? false) || (history.days.get(date)?.habits.includes('creatine') ?? false),
    weighedRecently,
  }
}

export function questsFor(history: History, date: string, o: QuestOptions) {
  return dailyQuests(dayOf(history, date), questContext(history, date, o))
}

export const XP = {
  meal: 10,
  /** Meals beyond this in a day earn nothing more: XP rewards showing up, not splitting a meal into entries. */
  mealsPerDay: 4,
  proteinTarget: 30,
  weighIn: 10,
  dailyQuests: 30,
  weeklyQuest: 50,
  lesson: 20,
} as const

/**
 * Weigh-in XP is paid once per Monday-to-Sunday week, on the week's first
 * weighed day. Weighing every day earns nothing more than weighing once.
 */
function firstWeighInOfWeek(history: History, date: string): boolean {
  if (!history.days.get(date)?.weighed) return false
  for (let d = weekStart(date); d < date; d = addDays(d, 1)) if (history.days.get(d)?.weighed) return false
  return true
}

/** The day a Monday-to-Sunday week reached its weekly quest, or null. */
function weeklyQuestDay(history: History, monday: string): string | null {
  let active = 0
  for (let i = 0; i < 7; i++) {
    const date = addDays(monday, i)
    if (history.days.has(date) && ++active === WEEKLY_QUEST_DAYS) return date
  }
  return null
}

/** XP earned by one day's log. Never negative, and nothing in it depends on calories. */
export function dayXp(history: History, date: string, o: QuestOptions): number {
  const d = history.days.get(date)
  if (!d) return 0
  return (
    Math.min(d.meals, XP.mealsPerDay) * XP.meal +
    (proteinTargetReached(d) ? XP.proteinTarget : 0) +
    (firstWeighInOfWeek(history, date) ? XP.weighIn : 0) +
    (allQuestsDone(questsFor(history, date, o)) ? XP.dailyQuests : 0)
  )
}

/**
 * XP earned on each date: the day's log, the weekly quest on the day it was
 * reached, and each lesson on the day it was finished (`lessonsDone`: id -> date).
 */
export function earnedXpByDay(history: History, o: QuestOptions, lessonsDone: Readonly<Record<string, string>> = {}): Map<string, number> {
  const out = new Map<string, number>()
  const add = (date: string, xp: number) => {
    if (xp > 0) out.set(date, (out.get(date) ?? 0) + xp)
  }
  const weeks = new Set<string>()
  for (const date of history.days.keys()) {
    add(date, dayXp(history, date, o))
    weeks.add(weekStart(date))
  }
  for (const monday of weeks) {
    const done = weeklyQuestDay(history, monday)
    if (done != null) add(done, XP.weeklyQuest)
  }
  for (const date of Object.values(lessonsDone)) add(date, XP.lesson)
  return out
}

/** The one sum every XP figure is read with: the level bar (all days) and the weekly review (its 7). Dates inclusive. */
export function sumXp(byDay: Readonly<Record<string, number>>, from: string, to: string): number {
  let xp = 0
  for (const [date, n] of Object.entries(byDay)) if (date >= from && date <= to) xp += n
  return xp
}

/**
 * Lifetime XP, kept per day. `shown` is what each day showed last time (the
 * data layer stores it); a day now shows the larger of that and what it earns.
 *
 * So XP never goes down (an entry deleted or edited, an XP rule changed in an
 * update), and nothing reversible mints it: turning creatine tracking on and
 * off, or a log, its undo and the same log again, lands on the same day's
 * high-water mark instead of paying twice. New XP on any day shows at once,
 * except what only re-earns XP that day already showed.
 *
 * `legacyXp` is the single total stored before XP was kept per day; while no
 * day is stored yet, any XP it held above the log is dated to today.
 */
export function lifetimeXp(
  history: History,
  o: QuestOptions & { lessonsDone: Readonly<Record<string, string>>; shown: Readonly<Record<string, number>>; legacyXp?: number },
): { xp: number; byDay: Record<string, number> } {
  const earned = earnedXpByDay(history, o, o.lessonsDone)
  const dates = [...new Set([...earned.keys(), ...Object.keys(o.shown)])].sort()
  const byDay: Record<string, number> = {}
  for (const d of dates) byDay[d] = Math.max(earned.get(d) ?? 0, o.shown[d] ?? 0)
  let xp = sumXp(byDay, '0000-00-00', '9999-99-99')
  if (Object.keys(o.shown).length === 0 && (o.legacyXp ?? 0) > xp) {
    byDay[o.today] = (byDay[o.today] ?? 0) + o.legacyXp! - xp
    xp = o.legacyXp!
  }
  return { xp, byDay }
}

/** XP needed to reach each tier. Named for the gym floor, not for rank. */
export const TIERS = [
  { name: 'Warm-Up', xp: 0 },
  { name: 'First Rep', xp: 100 },
  { name: 'Working Set', xp: 300 },
  { name: 'Regular', xp: 700 },
  { name: 'Plate Loader', xp: 1300 },
  { name: 'Heavy Single', xp: 2200 },
  { name: 'Volume Block', xp: 3500 },
  { name: 'Iron Habit', xp: 5200 },
  { name: 'Platform Ready', xp: 7500 },
  { name: 'Barbell Veteran', xp: 10500 },
] as const

export interface Level {
  /** 1-based. */
  level: number
  name: string
  xp: number
  /** XP at which this level started. */
  floorXp: number
  /** Null at the top tier. */
  nextXp: number | null
  nextName: string | null
  /** 0 to 1 through the current level; 1 at the top tier. */
  progress: number
}

export function levelFor(xp: number): Level {
  let i = 0
  while (i + 1 < TIERS.length && xp >= TIERS[i + 1]!.xp) i++
  const tier = TIERS[i]!
  const next = TIERS[i + 1] ?? null
  return {
    level: i + 1,
    name: tier.name,
    xp,
    floorXp: tier.xp,
    nextXp: next?.xp ?? null,
    nextName: next?.name ?? null,
    progress: next ? (xp - tier.xp) / (next.xp - tier.xp) : 1,
  }
}
