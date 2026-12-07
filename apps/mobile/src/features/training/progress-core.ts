import type { DbAdapter } from '@nutai/db-adapter'
import { proteinReached } from '@nutai/goals'
import { addDays, endOfLocalDay } from '../../data/today-core'

/**
 * What the Progress tab shows a lifter about eating: protein against target day
 * by day, and average calories against target. DB-only, tested under Node.
 *
 * Every day is read against the goal row IN FORCE THAT DAY (goals are
 * append-only), so changing a target never rewrites whether an earlier day
 * reached it.
 */

export interface HistoryDay {
  date: string
  kcal: number
  protein_g: number
  /** At least one logged meal. An unlogged day is unknown, not zero. */
  logged: boolean
  /**
   * The goal row's BASE target. Null for days before the first goal existed.
   * Only for averages: a per-day comparison must use that day's target in force,
   * `trainingDayCore(h, date).adjustedKcal` (shifted with "Eat more on training days"), as Home does.
   */
  targetKcal: number | null
  targetProtein_g: number | null
}

interface GoalRow {
  effective_from: number
  target_kcal: number
  protein_g: number
  adaptive: number
  rate_lb_per_week: number | null
}

const goalRows = (h: DbAdapter) =>
  h.all<GoalRow>('SELECT effective_from, target_kcal, protein_g, adaptive, rate_lb_per_week FROM goals ORDER BY effective_from ASC, id ASC')

/** The last `days` local days ending with `today`, oldest first. */
export async function dayHistoryCore(h: DbAdapter, today: string, days: number): Promise<HistoryDay[]> {
  const first = addDays(today, -(days - 1))
  const [totals, goals] = await Promise.all([
    h.all<{ d: string; kcal: number | null; p: number | null }>(
      `SELECT m.local_date AS d,
              SUM(li.snap_energy_kcal * li.grams / 100.0 * m.portion_eaten_fraction) AS kcal,
              SUM(li.snap_protein_g   * li.grams / 100.0 * m.portion_eaten_fraction) AS p
       FROM meals m
       JOIN log_items li ON li.meal_id = m.id
       WHERE m.local_date BETWEEN ? AND ? AND m.analysis_status IN ('complete','manual')
       GROUP BY m.local_date`,
      [first, today],
    ),
    goalRows(h),
  ])
  const byDate = new Map(totals.map((t) => [t.d, t]))

  const out: HistoryDay[] = []
  for (let i = 0; i < days; i++) {
    const date = addDays(first, i)
    const end = endOfLocalDay(date)
    let goal: GoalRow | null = null
    for (const g of goals) {
      if (g.effective_from > end) break
      goal = g
    }
    const t = byDate.get(date)
    out.push({
      date,
      kcal: t?.kcal ?? 0,
      protein_g: t?.p ?? 0,
      logged: t != null,
      targetKcal: goal?.target_kcal ?? null,
      targetProtein_g: goal?.protein_g ?? null,
    })
  }
  return out
}

// The shared rule (packages/goals reached.ts), so Progress agrees with Home, quests, the widget and the coach.
const reachedProtein = (d: HistoryDay) => d.logged && d.targetProtein_g != null && proteinReached(d.protein_g, d.targetProtein_g)

/**
 * Days the protein target was reached, out of the days that can be counted.
 *
 * Unlogged days are left out rather than counted against the user, and today
 * counts only once it has reached the target: the day is not over, so until
 * then it says nothing either way.
 */
export function proteinConsistency(days: readonly HistoryDay[], today: string): { reached: number; counted: number } {
  let reached = 0
  let counted = 0
  for (const d of days) {
    if (!d.logged || d.targetProtein_g == null) continue
    const hit = reachedProtein(d)
    if (d.date === today && !hit) continue
    counted++
    if (hit) reached++
  }
  return { reached, counted }
}

export interface CalorieWeek {
  /** Mean intake over the logged days. Null when none of the last 7 days was logged. */
  avgKcal: number | null
  /** Mean of the targets in force on those same days. */
  avgTargetKcal: number | null
  loggedDays: number
}

/**
 * The 7 days BEFORE today: today is not over, so it would drag the average down.
 * Averaged against the BASE target on purpose: the training-day shift keeps the
 * weekly total (n x training + (7 - n) x rest = 7 x base), so a week's mean of the
 * shifted targets is the base.
 */
export function calorieWeek(days: readonly HistoryDay[], today: string): CalorieWeek {
  const from = addDays(today, -7)
  const used = days.filter((d) => d.date >= from && d.date < today && d.logged && d.targetKcal != null)
  if (used.length === 0) return { avgKcal: null, avgTargetKcal: null, loggedDays: 0 }
  return {
    avgKcal: used.reduce((s, d) => s + d.kcal, 0) / used.length,
    avgTargetKcal: used.reduce((s, d) => s + (d.targetKcal as number), 0) / used.length,
    loggedDays: used.length,
  }
}
