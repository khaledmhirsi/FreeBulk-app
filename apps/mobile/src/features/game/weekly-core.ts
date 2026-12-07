import {
  classifyPace,
  computeTrend,
  LB_PER_KG,
  trendSlopeLbPerWeek,
  type PaceReading,
  type TrainingExperience,
  type WeightPoint,
} from '@nutai/goals'
import { addDays } from '../../data/today-core'
import { calorieWeek } from '../training/progress-core'
import { dayOf, sumXp, type History, type QuestOptions } from './progress-core'
import { dayNumber, proteinTargetReached } from './quests-core'

/**
 * The weekly review: the last 7 days, read from the same day facts as
 * everything else. Pure TypeScript. One suggestion, never a verdict.
 */

export interface WeeklyReview {
  from: string
  to: string
  /** Days with at least one meal, out of 7 (today included). */
  daysLogged: number
  proteinDays: number
  /**
   * Means over the logged days among the 7 BEFORE today (today is not over, so it
   * would drag them down). Calories come from `calorieWeek`, the function the
   * Progress tab uses, so the two screens show the same average. Null with no such day.
   */
  avgKcal: number | null
  avgProtein_g: number | null
  /** Means of the targets in force on those same days: the base, which the training-day shift preserves over a week. */
  kcalTarget: number | null
  proteinTarget_g: number | null
  /**
   * Slope of the smoothed weight trend, kg per week: `trendSlopeLbPerWeek`, the
   * function and window the Progress tab reads its pace from, so the two screens
   * cannot disagree. Null without a weigh-in this week and one before it.
   */
  trendKgPerWeek: number | null
  /** The trend read against the recommended range for the goal (packages/goals `classifyPace`). Null with no goal. */
  pace: PaceReading | null
  headline: string
  suggestion: string
  /** XP the level bar counts for these 7 days: the same per-day figures (`GameState.xpByDay`), the same sum. */
  xpEarned: number
}

const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null)

export function weeklyReview(
  history: History,
  weights: readonly WeightPoint[],
  o: QuestOptions & { experience?: TrainingExperience; xpByDay: Readonly<Record<string, number>> },
): WeeklyReview {
  const to = o.today
  const from = addDays(to, -6)
  const days = Array.from({ length: 7 }, (_, i) => dayOf(history, addDays(from, i)))
  const logged = days.filter((d) => d.meals > 0)
  const proteinDays = days.filter(proteinTargetReached).length

  const prior = Array.from({ length: 7 }, (_, i) => dayOf(history, addDays(to, i - 7)))
  const full = prior.filter((d) => d.meals > 0)
  const week = calorieWeek(
    prior.map((d) => ({
      date: d.date,
      kcal: d.kcal,
      protein_g: d.protein_g,
      logged: d.meals > 0,
      targetKcal: d.kcalTarget,
      targetProtein_g: d.proteinTarget_g,
    })),
    to,
  )
  const avgKcal = week.avgKcal
  const kcalTarget = week.avgTargetKcal
  const avgProtein_g = mean(full.map((d) => d.protein_g))
  const proteinTarget_g = mean(full.flatMap((d) => (d.proteinTarget_g == null ? [] : [d.proteinTarget_g])))

  // Trend, not raw readings, and the same inputs as the Progress tab's pace card:
  // the slope of the trend and the latest weigh-in.
  const trend = computeTrend(weights.filter((w) => w.day <= dayNumber(to)))
  const slopeLb = trendSlopeLbPerWeek(trend)
  const latestKg = trend.filter((t) => t.rawKg != null).at(-1)?.rawKg ?? null
  const weighedThisWeek = weights.some((w) => w.day >= dayNumber(from) && w.day <= dayNumber(to))
  const trendKgPerWeek = weighedThisWeek && slopeLb != null ? slopeLb / LB_PER_KG : null

  const goal = dayOf(history, to).goalType
  const pace = goal
    ? classifyPace({ goal, experience: o.experience, weightKg: latestKg ?? 0, slopeKgPerWeek: trendKgPerWeek })
    : null

  const r = Math.round
  let suggestion = 'Keep the same rhythm next week.'
  if (logged.length <= 2) {
    suggestion = 'Next week, log one meal a day. One photo is enough for the day to count.'
  } else if (avgProtein_g != null && proteinTarget_g != null && proteinDays < 4 && r(avgProtein_g) < r(proteinTarget_g)) {
    suggestion = `You averaged ${r(avgProtein_g)} g of protein against a ${r(proteinTarget_g)} g target. Next week, add one protein-first meal a day.`
  } else if (!weighedThisWeek) {
    suggestion = 'Weigh in twice next week so your trend has something to read.'
  } else if (pace && (pace.status === 'slower' || pace.status === 'faster')) {
    suggestion = pace.sentence
  } else if (goal === 'gain' && avgKcal != null && kcalTarget != null && avgKcal < kcalTarget * 0.9) {
    suggestion = `You averaged ${r(avgKcal)} kcal against a ${r(kcalTarget)} kcal target. Next week, add one more meal or snack on most days.`
  }

  const headline =
    proteinDays >= 5
      ? `Protein target reached on ${proteinDays} of 7 days.`
      : logged.length >= 5
        ? `You logged ${logged.length} of 7 days.`
        : logged.length > 0
          ? `You showed up on ${logged.length} ${logged.length === 1 ? 'day' : 'days'} this week.`
          : 'A fresh week. One log starts it.'

  return {
    from,
    to,
    daysLogged: logged.length,
    proteinDays,
    avgKcal,
    avgProtein_g,
    kcalTarget,
    proteinTarget_g,
    trendKgPerWeek,
    pace,
    headline,
    suggestion,
    xpEarned: sumXp(o.xpByDay, from, to),
  }
}
