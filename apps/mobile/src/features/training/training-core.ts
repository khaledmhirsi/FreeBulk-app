import type { DbAdapter } from '@nutai/db-adapter'
import { safeFloor, type Sex, type TrainingExperience } from '@nutai/goals'
import { addDays, endOfLocalDay, rolloverIntoCore } from '../../data/today-core'

/**
 * Training-day awareness, DB-only (ZERO React Native imports, tested under Node).
 *
 * Whether a day is a training day is decided, in order, by:
 *   1. a workout logged that day (`exercise_entries`, any provenance),
 *   2. the user's one-tap choice for that date,
 *   3. a workout in Apple Health today (passed in; the core never touches HealthKit),
 *   4. their usual training weekdays.
 * That decides the LABEL. The day's calories follow the usual weekdays alone:
 * the split below assumes exactly those days are training days, so letting a
 * logged workout or a one-tap choice move calories would change the weekly total.
 * Health workouts only relabel the day: they never become `exercise_entries`
 * rows, so a workout typed in here and recorded by a watch is not counted twice.
 */

export const TRAINING_KEYS = {
  /** JS weekday numbers (0 = Sunday), comma separated: "1,3,5". */
  weekdays: 'training.weekdays',
  /** "1" when calories shift toward training days. Default off. */
  eatMore: 'training.eatMore',
  experience: 'training.experience',
} as const

/** Per-date choice: "1" training, "0" rest. Absent means "follow the usual weekdays". */
export const trainingDayKey = (date: string) => `training.day.${date}`

export type TrainingSource = 'workout' | 'manual' | 'health' | 'pattern' | 'none'

export function parseWeekdays(value: string | null | undefined): number[] {
  const days = (value ?? '')
    .split(',')
    .map((s) => (s.trim() === '' ? NaN : Number(s)))
    .filter((n) => Number.isInteger(n) && n >= 0 && n <= 6)
  return [...new Set(days)].sort((a, b) => a - b)
}

export function parseExperience(value: string | null | undefined): TrainingExperience {
  return value === 'beginner' || value === 'advanced' ? value : 'intermediate'
}

export function weekdayOf(date: string): number {
  const [y, m, d] = date.split('-').map(Number)
  // Noon, so a DST jump can never land the date in a neighbouring day.
  return new Date(y!, m! - 1, d!, 12).getDay()
}

export function resolveTrainingDay(input: {
  workoutLogged: boolean
  /** The per-date choice; null when the user has not made one. */
  override: boolean | null
  /** Apple Health has a workout for the day. */
  healthWorkout: boolean
  weekday: number
  weekdays: readonly number[]
}): { isTraining: boolean; source: TrainingSource } {
  if (input.workoutLogged) return { isTraining: true, source: 'workout' }
  if (input.override != null) return { isTraining: input.override, source: 'manual' }
  if (input.healthWorkout) return { isTraining: true, source: 'health' }
  if (input.weekdays.length === 0) return { isTraining: false, source: 'none' }
  return { isTraining: input.weekdays.includes(input.weekday), source: 'pattern' }
}

/**
 * How many kcal a training day sits above a rest day when "Eat more on
 * training days" is on. An app CONVENTION, deliberately small: no reliable
 * source shows calorie cycling beats matched even intake (muscle_gain_evidence.md
 * section 4, rule 20), so this is a preference, never a performance claim.
 */
export const TRAINING_DAY_SHIFT_KCAL = 200

/**
 * Split one daily target into a training-day and a rest-day target with the
 * SAME weekly total: n x training + (7 - n) x rest = 7 x base.
 *
 * Rest days never go below `floorKcal`; when the floor bites, the training-day
 * bonus shrinks with it so the weekly total still holds. Protein is not an
 * input: it does not move.
 *
 * Exact values, not rounded: rounding each day to whole kcal moves the weekly
 * total by a few kcal at most, and callers round only for display.
 */
export function trainingDayTargets(input: {
  baseKcal: number
  trainingDaysPerWeek: number
  floorKcal?: number
  shiftKcal?: number
}): { trainingKcal: number; restKcal: number } {
  const n = Math.max(0, Math.min(7, Math.round(input.trainingDaysPerWeek)))
  // Every day the same type: nothing to shift between.
  if (n === 0 || n === 7) return { trainingKcal: input.baseKcal, restKcal: input.baseKcal }

  const shift = Math.max(0, input.shiftKcal ?? TRAINING_DAY_SHIFT_KCAL)
  const room = Math.max(0, input.baseKcal - (input.floorKcal ?? 0))
  const down = Math.min((shift * n) / 7, room)
  const up = (down * (7 - n)) / n
  return { trainingKcal: input.baseKcal + up, restKcal: input.baseKcal - down }
}

export interface TrainingDay {
  date: string
  isTraining: boolean
  source: TrainingSource
  /** The first Apple Health workout's activity, set only when it decided the day (`source: 'health'`). */
  healthWorkoutName: string | null
  weekdays: number[]
  eatMore: boolean
  experience: TrainingExperience
  /** The goal row's target for that day. Null before onboarding. */
  baseKcal: number | null
  /**
   * What the day's budget should be measured against: `baseKcal` unless
   * `eatMore` is on, then the training-day or rest-day target of the day's
   * USUAL type (`weekdays`), whatever `isTraining` says. Whole kcal.
   */
  adjustedKcal: number | null
  /** What each day type gets with the option on (both equal `baseKcal` when there is nothing to shift). */
  trainingKcal: number | null
  restKcal: number | null
  /** Unchanged by the shift, by construction. */
  protein_g: number | null
}

export async function trainingDayCore(
  h: DbAdapter,
  date: string,
  health: { healthWorkoutToday?: boolean; healthWorkoutName?: string | null } = {},
): Promise<TrainingDay> {
  const dayKey = trainingDayKey(date)
  const [workout, rows, goal, profile] = await Promise.all([
    h.get<{ c: number }>('SELECT COUNT(*) c FROM exercise_entries WHERE local_date = ?', [date]),
    h.all<{ key: string; value: string }>('SELECT key, value FROM settings WHERE key IN (?,?,?,?)', [
      TRAINING_KEYS.weekdays,
      TRAINING_KEYS.eatMore,
      TRAINING_KEYS.experience,
      dayKey,
    ]),
    h.get<{ target_kcal: number; protein_g: number; bmr: number }>(
      'SELECT target_kcal, protein_g, bmr FROM goals WHERE effective_from <= ? ORDER BY effective_from DESC, id DESC LIMIT 1',
      [endOfLocalDay(date)],
    ),
    h.get<{ sex: string | null }>('SELECT sex FROM user_profile WHERE id = 1'),
  ])
  const s = new Map(rows.map((r) => [r.key, r.value]))

  const weekdays = parseWeekdays(s.get(TRAINING_KEYS.weekdays))
  const eatMore = s.get(TRAINING_KEYS.eatMore) === '1'
  const choice = s.get(dayKey)
  const { isTraining, source } = resolveTrainingDay({
    workoutLogged: (workout?.c ?? 0) > 0,
    override: choice === '1' ? true : choice === '0' ? false : null,
    healthWorkout: health.healthWorkoutToday === true,
    weekday: weekdayOf(date),
    weekdays,
  })

  const sex: Sex = profile?.sex === 'male' || profile?.sex === 'female' ? profile.sex : 'unspecified'
  const split = goal
    ? trainingDayTargets({
        baseKcal: goal.target_kcal,
        trainingDaysPerWeek: weekdays.length,
        floorKcal: safeFloor(sex, goal.bmr),
      })
    : null
  const usuallyTraining = weekdays.includes(weekdayOf(date))
  const adjustedKcal = !goal || !split ? null : !eatMore ? goal.target_kcal : usuallyTraining ? split.trainingKcal : split.restKcal

  return {
    date,
    isTraining,
    source,
    healthWorkoutName: source === 'health' ? (health.healthWorkoutName ?? 'Workout') : null,
    weekdays,
    eatMore,
    experience: parseExperience(s.get(TRAINING_KEYS.experience)),
    baseKcal: goal ? Math.round(goal.target_kcal) : null,
    adjustedKcal: adjustedKcal == null ? null : Math.round(adjustedKcal),
    trainingKcal: split ? Math.round(split.trainingKcal) : null,
    restKcal: split ? Math.round(split.restKcal) : null,
    protein_g: goal ? Math.round(goal.protein_g) : null,
  }
}

/**
 * Calories carried into `date`, measured against the target yesterday's budget
 * really used: with "Eat more on training days" on, that is yesterday's
 * training-day or rest-day target, not the goal row's base.
 */
export async function rolloverIntoDayCore(h: DbAdapter, date: string, opts: { enabled: boolean; capKcal: number }): Promise<number> {
  if (!opts.enabled || opts.capKcal <= 0) return 0
  const yesterday = await trainingDayCore(h, addDays(date, -1))
  return rolloverIntoCore(h, date, { ...opts, targetKcal: yesterday.adjustedKcal })
}
