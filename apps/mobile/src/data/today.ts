import { HEALTH_PLATFORM, readToday, type HealthReadout } from '../health/store'
import { rolloverIntoDayCore, trainingDayCore, type TrainingDay } from '../features/training/training-core'
import { lenientStreak, proteinStreak, weekSolid, loadHistoryCore, type History } from '../features/game/progress-core'
import { sharedRead } from './events'
import { db, localDate, loadPreferences, type CurrentGoal, type Preferences } from './repo'
import {
  computeBudget,
  dayTotalsCore,
  exerciseForDayCore,
  goalForDayCore,
  microReferences,
  type DayBudget,
  type DayExercise,
  type DayTotals,
  type MicroReferences,
  type Streak,
} from './today-core'

/**
 * One read of everything a "today" surface shows — Home, widgets, the Health
 * summary — so they cannot disagree about a number.
 */
export interface TodayState {
  date: string
  isToday: boolean
  goal: CurrentGoal | null
  totals: DayTotals
  exercise: DayExercise
  /** Null on web, for past days, or when Health sync is off. Fields inside are null when Health returned nothing. */
  health: HealthReadout | null
  /** Null until onboarding has produced a goal. */
  budget: DayBudget | null
  /** Fiber target, sodium ceiling, and an intentionally absent sugar target. Null until there is a goal. */
  micros: MicroReferences | null
  /** Days in a row with the protein target reached; today counts once reached. */
  proteinStreak: number
  /** Monday to Sunday of this week, protein target reached. */
  weekSolid: boolean[]
  /** Lenient: rest days do not break the run, and `activeLast7` is the number to show. */
  streak: Streak & { activeLast7: number; totalActiveDays: number; bestRun: number }
  prefs: Preferences
  /** Training or rest day, and the day's target when calories shift toward training days. */
  training: TrainingDay
}

/**
 * Health numbers change on the scale of minutes, but loadToday runs after every
 * log event and widget refresh. Reuse a readout for 60 s rather than issuing
 * three HealthKit queries per event.
 */
const HEALTH_TTL_MS = 60_000
let healthCache: { date: string; at: number; value: HealthReadout } | null = null

async function healthToday(date: string, now: number): Promise<HealthReadout> {
  if (healthCache && healthCache.date === date && now - healthCache.at < HEALTH_TTL_MS) return healthCache.value
  const value = await readToday(now)
  healthCache = { date, at: now, value }
  return value
}

/** Today's Health readout when sync is on (iOS and Android), else null. Shared so Log Weight and the training card see the same cached read. */
export function healthIfOn(date: string, now: number, prefs: Preferences): Promise<HealthReadout | null> {
  return date === localDate(now) && prefs.healthSync && HEALTH_PLATFORM ? healthToday(date, now) : Promise.resolve(null)
}

/** What a Health workout tells `trainingDayCore`. */
export const healthTrainingInput = (health: HealthReadout | null) => ({
  healthWorkoutToday: (health?.workoutsToday ?? 0) > 0,
  healthWorkoutName: health?.firstWorkoutName ?? null,
})

/** Every logged day. One read per change, shared by the streak below and the game cards. */
export function loadHistory(now = Date.now()): Promise<History> {
  return sharedRead('history', now, async () => loadHistoryCore(await db()))
}

/**
 * Home, Food, Workouts, Progress, the widget and the coach all reload on the same change and all
 * want this: they share one read (`sharedRead`), keyed by the day asked for and the day it is.
 */
export function loadToday(date = localDate(Date.now()), now = Date.now()): Promise<TodayState> {
  return sharedRead(`today:${date}:${localDate(now)}`, now, () => read(date, now))
}

async function read(date: string, now: number): Promise<TodayState> {
  const h = await db()
  const isToday = date === localDate(now)
  const prefs = await loadPreferences()

  const [totals, exercise, { streak, proteinStreak: pStreak, weekSolid: solid }, rolloverKcal, health] = await Promise.all([
    dayTotalsCore(h, date),
    exerciseForDayCore(h, date),
    loadHistory(now).then((history) => {
      const today = localDate(now)
      return { streak: lenientStreak(history, today), proteinStreak: proteinStreak(history, today), weekSolid: weekSolid(history, today) }
    }),
    rolloverIntoDayCore(h, date, { enabled: prefs.rollover, capKcal: prefs.rolloverCapKcal }),
    healthIfOn(date, now, prefs),
  ])
  // After Health: an Apple Health workout can mark today a training day (the label only).
  const training = await trainingDayCore(h, date, healthTrainingInput(health))

  // "Eat more on training days" moves calories between day types here, once, so Home,
  // the widget and the coach all measure against the same target. Protein and fat stay;
  // carbs remain the derived value. A past day is read against its own goal row.
  const goal: CurrentGoal | null = await goalForDayCore(h, date, training)

  const budget = goal
    ? computeBudget({
        baseKcal: goal.targetKcal,
        rolloverKcal,
        manualBurnedKcal: exercise.manualKcal,
        healthActiveKcal: health?.activeEnergyToday ?? null,
        addBurned: prefs.addBurnedCalories,
      })
    : null

  const micros = goal ? microReferences(goal.targetKcal) : null

  return { date, isToday, goal, totals, exercise, health, budget, micros, streak, proteinStreak: pStreak, weekSolid: solid, prefs, training }
}
