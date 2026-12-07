import type { DbAdapter, SqlValue } from '@nutai/db-adapter'
import { carbsRemainder, isDayCompleteEnough, type Goal } from '@nutai/goals'
import { displayWorkoutName } from '../exercise/workout-name'
import type { CurrentGoal } from './repo'

/**
 * Everything "today" is made of, as DB-only functions with ZERO React Native
 * imports — same split as saved-meals-core.ts, so the arithmetic is tested under
 * Node against a real SQLite.
 */

// ---------------------------------------------------------------------------
// Date helpers (local calendar days as YYYY-MM-DD)
// ---------------------------------------------------------------------------

function parseLocal(date: string): Date {
  const [y, m, d] = date.split('-').map(Number)
  // Noon, so a DST jump can never push the arithmetic into a neighbouring day.
  return new Date(y!, m! - 1, d!, 12)
}

function fmt(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

export function addDays(date: string, n: number): string {
  const d = parseLocal(date)
  d.setDate(d.getDate() + n)
  return fmt(d)
}

/** Last millisecond of a local day — "the goal in force that day" is read at this instant. */
export function endOfLocalDay(date: string): number {
  const d = parseLocal(date)
  d.setHours(23, 59, 59, 999)
  return d.getTime()
}

// ---------------------------------------------------------------------------
// Totals
// ---------------------------------------------------------------------------

export interface DayTotals {
  kcal: number
  protein_g: number
  fat_g: number
  carbs_g: number
  /** Null-snapshot rows (no fiber/sugar/sodium in the source) count as unknown, not zero — see `microCoverage`. */
  fiber_g: number
  sugar_g: number
  sodium_mg: number
  /**
   * Share of logged items (0–1) whose source row actually carries fiber/sugar/sodium.
   * Below 1, the micro totals are a floor, and the UI must say so.
   */
  microCoverage: number
  mealCount: number
  distinctSlots: number
  pendingCount: number
}

/**
 * Derived from log_items on every read, never stored.
 *
 * `day_summaries` exists as a cache for the widget, but it is droppable and
 * rebuildable — this query is the source of truth.
 */
export async function dayTotalsCore(h: DbAdapter, date: string): Promise<DayTotals> {
  const row = await h.get<{
    kcal: number | null
    p: number | null
    f: number | null
    c: number | null
    fib: number | null
    sug: number | null
    sod: number | null
    items: number | null
    with_micros: number | null
    meals: number | null
    slots: number | null
  }>(
    `SELECT
       SUM(li.snap_energy_kcal * li.grams / 100.0 * m.portion_eaten_fraction) AS kcal,
       SUM(li.snap_protein_g   * li.grams / 100.0 * m.portion_eaten_fraction) AS p,
       SUM(li.snap_fat_g       * li.grams / 100.0 * m.portion_eaten_fraction) AS f,
       SUM(li.snap_carb_g      * li.grams / 100.0 * m.portion_eaten_fraction) AS c,
       SUM(li.snap_fiber_g     * li.grams / 100.0 * m.portion_eaten_fraction) AS fib,
       SUM(li.snap_sugar_g     * li.grams / 100.0 * m.portion_eaten_fraction) AS sug,
       SUM(li.snap_sodium_mg   * li.grams / 100.0 * m.portion_eaten_fraction) AS sod,
       COUNT(li.id) AS items,
       SUM(CASE WHEN li.snap_fiber_g IS NOT NULL AND li.snap_sugar_g IS NOT NULL
                 AND li.snap_sodium_mg IS NOT NULL THEN 1 ELSE 0 END) AS with_micros,
       COUNT(DISTINCT m.id)        AS meals,
       COUNT(DISTINCT m.meal_slot) AS slots
     FROM meals m
     JOIN log_items li ON li.meal_id = m.id
     WHERE m.local_date = ? AND m.analysis_status IN ('complete','manual')`,
    [date],
  )

  const pending = await h.get<{ c: number }>(
    `SELECT COUNT(*) c FROM meals
     WHERE local_date = ? AND analysis_status IN ('captured','queued','analyzing')`,
    [date],
  )

  return {
    kcal: row?.kcal ?? 0,
    protein_g: row?.p ?? 0,
    fat_g: row?.f ?? 0,
    carbs_g: row?.c ?? 0,
    fiber_g: row?.fib ?? 0,
    sugar_g: row?.sug ?? 0,
    sodium_mg: row?.sod ?? 0,
    microCoverage: row?.items ? (row.with_micros ?? 0) / row.items : 1,
    mealCount: row?.meals ?? 0,
    distinctSlots: row?.slots ?? 0,
    // Pending scans contribute ZERO calories. A number that silently grows later
    // is worse than a number that is visibly incomplete.
    pendingCount: pending?.c ?? 0,
  }
}

// ---------------------------------------------------------------------------
// Fiber / sugar / sodium reference values
// ---------------------------------------------------------------------------

export interface MicroReferences {
  /** Dietary Guidelines for Americans: 14 g per 1,000 kcal. A goal to reach. */
  fiberTarget_g: number
  /** DGA upper limit for adults. A ceiling, not a goal. */
  sodiumLimit_mg: number
  /**
   * Deliberately null. The guideline (<10% of kcal) is for ADDED sugar; logged
   * rows carry TOTAL sugar (fruit, milk). Showing total sugar against an
   * added-sugar limit would flag a bowl of berries as a problem.
   */
  sugarTarget_g: null
}

export function microReferences(targetKcal: number): MicroReferences {
  return {
    fiberTarget_g: Math.round((14 * targetKcal) / 1000),
    sodiumLimit_mg: 2300,
    sugarTarget_g: null,
  }
}

// ---------------------------------------------------------------------------
// Exercise
// ---------------------------------------------------------------------------

export interface ExerciseEntry {
  id: number
  name: string
  kcal: number
  provenance: string
  loggedAt: number
  /** The sets of a lifting session; 0 for any other workout. */
  sets: number
}

export interface DayExercise {
  entries: ExerciseEntry[]
  /** Sum of typed-in workouts. Health-imported energy is reported separately, never folded in here. */
  manualKcal: number
}

export async function exerciseForDayCore(h: DbAdapter, date: string): Promise<DayExercise> {
  const rows = await h.all<{ id: number; name: string; kcal: number; provenance: string; logged_at: number; sets: number }>(
    `SELECT e.id, e.name, e.kcal, e.provenance, e.logged_at,
            (SELECT COUNT(*) FROM workout_sets s WHERE s.exercise_entry_id = e.id) AS sets
       FROM exercise_entries e WHERE e.local_date = ? ORDER BY e.logged_at ASC`,
    [date],
  )
  const entries = rows.map((r) => ({
    id: r.id,
    name: displayWorkoutName(r.name),
    kcal: r.kcal,
    provenance: r.provenance,
    loggedAt: r.logged_at,
    sets: r.sets,
  }))
  return {
    entries,
    manualKcal: entries.filter((e) => e.provenance === 'manual').reduce((a, e) => a + e.kcal, 0),
  }
}

/** The exact row a delete removed, and the sets of a lifting session with it, for Undo. */
export interface ExerciseSnapshot {
  row: Record<string, SqlValue>
  sets: Record<string, SqlValue>[]
}

/** Deletes a workout and its sets, and returns what was removed (null if it was already gone). */
export async function deleteExerciseCore(h: DbAdapter, id: number): Promise<ExerciseSnapshot | null> {
  return h.transaction(async (tx) => {
    const row = await tx.get<Record<string, SqlValue>>('SELECT * FROM exercise_entries WHERE id = ?', [id])
    const sets = await tx.all<Record<string, SqlValue>>('SELECT * FROM workout_sets WHERE exercise_entry_id = ? ORDER BY id', [id])
    await tx.run('DELETE FROM workout_sets WHERE exercise_entry_id = ?', [id])
    await tx.run('DELETE FROM exercise_entries WHERE id = ?', [id])
    return row ? { row, sets } : null
  })
}

/** Undo for deleteExerciseCore: the same row, with the same id unless a newer workout has taken it, and its sets. */
export async function restoreExerciseCore(h: DbAdapter, { row, sets }: ExerciseSnapshot): Promise<void> {
  await h.transaction(async (tx) => {
    const taken = await tx.get('SELECT 1 AS x FROM exercise_entries WHERE id = ?', [row.id ?? null])
    const cols = Object.keys(row).filter((c) => !(taken && c === 'id'))
    const { lastInsertRowId } = await tx.run(
      `INSERT INTO exercise_entries (${cols.join(',')}) VALUES (${cols.map(() => '?').join(',')})`,
      cols.map((c) => row[c] ?? null),
    )
    for (const set of sets) {
      // A set's own id is not kept: nothing refers to it, and a newer set may have taken it.
      const setCols = Object.keys(set).filter((c) => c !== 'id')
      await tx.run(
        `INSERT INTO workout_sets (${setCols.join(',')}) VALUES (${setCols.map(() => '?').join(',')})`,
        setCols.map((c) => (c === 'exercise_entry_id' ? Number(lastInsertRowId) : (set[c] ?? null))),
      )
    }
  })
}

/** A logged workout in a list. A lifting session also has a length and sets; any other workout has 0 of each. */
export interface WorkoutRow {
  id: number
  name: string
  kcal: number
  date: string
  loggedAt: number
  durationMin: number | null
  exercises: number
  sets: number
}

/** The newest workouts across all days, newest first. */
export async function recentWorkoutsCore(h: DbAdapter, limit = 10): Promise<WorkoutRow[]> {
  const rows = await h.all<{ id: number; name: string; kcal: number; local_date: string; logged_at: number; duration_min: number | null; exercises: number; sets: number }>(
    `SELECT e.id, e.name, e.kcal, e.local_date, e.logged_at, e.duration_min,
            (SELECT COUNT(DISTINCT s.exercise_order) FROM workout_sets s WHERE s.exercise_entry_id = e.id) AS exercises,
            (SELECT COUNT(*) FROM workout_sets s WHERE s.exercise_entry_id = e.id) AS sets
       FROM exercise_entries e ORDER BY e.logged_at DESC, e.id DESC LIMIT ?`,
    [limit],
  )
  return rows.map((r) => ({
    id: r.id,
    name: displayWorkoutName(r.name),
    kcal: r.kcal,
    date: r.local_date,
    loggedAt: r.logged_at,
    durationMin: r.duration_min,
    exercises: r.exercises,
    sets: r.sets,
  }))
}

export interface WorkoutLog {
  /** The newest workouts across all days, newest first. */
  recent: WorkoutRow[]
  /** Workouts logged on each of the seven days ending `today`, oldest first (the week strip's order). */
  week: number[]
}

/** The Workouts tab's read: the latest workouts, and how many each of the last seven days has. */
export async function workoutLogCore(h: DbAdapter, today: string, limit = 10): Promise<WorkoutLog> {
  const days = Array.from({ length: 7 }, (_, i) => addDays(today, i - 6))
  const [recent, counts] = await Promise.all([
    recentWorkoutsCore(h, limit),
    h.all<{ local_date: string; n: number }>(
      'SELECT local_date, COUNT(*) AS n FROM exercise_entries WHERE local_date BETWEEN ? AND ? GROUP BY local_date',
      [days[0]!, today],
    ),
  ])
  const byDay = new Map(counts.map((c) => [c.local_date, c.n]))
  return {
    recent,
    week: days.map((d) => byDay.get(d) ?? 0),
  }
}

// ---------------------------------------------------------------------------
// Rollover
// ---------------------------------------------------------------------------

/**
 * The goal one day is measured against: every number from the ONE goal row in
 * force that day (the first row, for a day before there was any), so a past day
 * never mixes that day's calories with today's protein and fat. Only with "Eat
 * more on training days" on does the day's kcal move, and carbs, the remainder, with it.
 */
export async function goalForDayCore(
  h: DbAdapter,
  date: string,
  training: { eatMore: boolean; adjustedKcal: number | null },
): Promise<CurrentGoal | null> {
  type Row = {
    goal_type: string
    target_kcal: number
    target_raw_kcal: number
    floor_applied: number
    protein_g: number
    fat_g: number
    bmr: number
    tdee: number
    adaptive: number
    effective_from: number
  }
  const row =
    (await h.get<Row>('SELECT * FROM goals WHERE effective_from <= ? ORDER BY effective_from DESC, id DESC LIMIT 1', [
      endOfLocalDay(date),
    ])) ?? (await h.get<Row>('SELECT * FROM goals ORDER BY effective_from ASC, id ASC LIMIT 1'))
  if (!row) return null

  const shifted = training.eatMore && training.adjustedKcal != null
  const targetKcal = shifted ? training.adjustedKcal! : row.target_kcal
  return {
    goalType: row.goal_type as Goal,
    targetKcal,
    targetRawKcal: row.target_raw_kcal,
    floorApplied: row.floor_applied === 1,
    protein_g: row.protein_g,
    fat_g: row.fat_g,
    // Re-derived, never read back raw (same rule as currentGoal in repo.ts).
    carbs_g: carbsRemainder(targetKcal, row.protein_g, row.fat_g),
    bmr: row.bmr,
    tdee: row.tdee,
    adaptive: row.adaptive === 1,
    effectiveFrom: row.effective_from,
  }
}

/**
 * Calories carried into `date` from the day before.
 *
 * - Measured against `targetKcal`, yesterday's own target with nothing carried
 *   into it (`rolloverIntoDayCore` passes the training-day-adjusted one; null
 *   before there was a goal). Rollover never compounds.
 * - Capped (onboarding promises 200), so nobody banks a week for a binge.
 * - Zero unless yesterday was complete enough to trust (same rule the adaptive
 *   loop uses). Otherwise forgetting to log dinner would be rewarded with a
 *   bigger budget today.
 */
export async function rolloverIntoCore(
  h: DbAdapter,
  date: string,
  opts: { enabled: boolean; capKcal: number; targetKcal: number | null },
): Promise<number> {
  if (!opts.enabled || opts.capKcal <= 0) return 0
  const yesterday = addDays(date, -1)
  const target = opts.targetKcal
  if (target == null) return 0

  const t = await dayTotalsCore(h, yesterday)
  const trusted = isDayCompleteEnough({
    mealCount: t.mealCount,
    distinctSlotCount: t.distinctSlots,
    hasQueuedEntries: t.pendingCount > 0,
  })
  if (!trusted) return 0

  return Math.round(Math.min(opts.capKcal, Math.max(0, target - t.kcal)))
}

// ---------------------------------------------------------------------------
// Budget
// ---------------------------------------------------------------------------

export interface DayBudget {
  /** The goal row's target. */
  baseKcal: number
  rolloverKcal: number
  /** Everything burned today that we know of (manual workouts + Health active energy). */
  burnedKcal: number
  /** The part of burnedKcal added to the budget — 0 unless the user opted in. */
  burnedAddedKcal: number
  /** What "Calories left" is measured against. */
  targetKcal: number
}

export function computeBudget(input: {
  baseKcal: number
  rolloverKcal: number
  manualBurnedKcal: number
  healthActiveKcal: number | null
  addBurned: boolean
}): DayBudget {
  const burned = Math.round(input.manualBurnedKcal + (input.healthActiveKcal ?? 0))
  const added = input.addBurned ? burned : 0
  return {
    baseKcal: Math.round(input.baseKcal),
    rolloverKcal: input.rolloverKcal,
    burnedKcal: burned,
    burnedAddedKcal: added,
    targetKcal: Math.round(input.baseKcal + input.rolloverKcal + added),
  }
}

// ---------------------------------------------------------------------------
// Streak
// ---------------------------------------------------------------------------

export interface Streak {
  /** Consecutive days with at least one logged meal. */
  days: number
  loggedToday: boolean
}
