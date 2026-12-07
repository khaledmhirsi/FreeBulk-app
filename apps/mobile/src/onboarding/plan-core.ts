import { bmi, LB_PER_KG, recommendedRateBand, UNDERWEIGHT_BMI, type Goal } from '@nutai/goals'
import { ageFrom } from './store'

/**
 * From the onboarding answers to the two things the calorie maths needs: a
 * direction and a pace. Pure, so the plan screen and persist cannot disagree.
 */

/**
 * A goal weight closer than this is not a target. 2 lb is inside what one day
 * of water, salt and timing moves the scale.
 */
export const GOAL_WEIGHT_THRESHOLD_LB = 2

/** A goal weight is reached over about this many weeks, within the pace limits below. */
const WEEKS_TO_GOAL = 12

export interface PlanInputs {
  /** The direction the targets are computed for. Not always the one chosen: see `deficitWithheld`. */
  goal: Goal
  /** Unsigned lb per week. 0 when maintaining. */
  rateLbPerWeek: number
  /** The goal weight, when one was given in the chosen direction. */
  targetKg: number | null
  /**
   * "Lose fat" was chosen but no deficit is set: the person is under 18
   * ('minor'), or the current or goal weight is under BMI 18.5 ('underweight').
   */
  deficitWithheld: DeficitGuard
}

export type DeficitGuard = false | 'minor' | 'underweight'

/** A deficit is a decision for an adult. 13 stays the minimum age to use the app. */
export const ADULT_AGE = 18

export const MINOR_NOTE =
  'Under 18, FreeBulk holds calories at maintenance instead of setting a deficit. For fat loss, talk to a doctor, a parent or a coach first.'

/** Shown when protein and fat were set from a reference weight, not the full body weight. */
export const REFERENCE_NOTE = 'Protein is set from a reference weight for your height, not your full body weight.'

/** Shown when protein and fat alone fill the calories, so carbs are zero. */
export const CARBS_FLOORED_NOTE =
  'Protein and fat use all of your calories, so carbs are 0 g. You can raise calories or lower protein or fat in Profile, under Targets and Rules.'

/** Same words as the onboarding plan screen, for the same guard. */
export const UNDERWEIGHT_NOTE =
  'Your current or goal weight is below a BMI of 18.5, so this plan holds your calories at maintenance instead of cutting them. You can find support resources in Profile, under Help and Privacy.'

/**
 * The same guard after onboarding, for Edit Goals: why this person cannot set a
 * calorie target below maintenance, or false.
 *
 * With the full birth date, the real age decides. Profiles from before it was
 * stored have only the birth year, so anyone who could still be 17 this year
 * counts as a minor until they confirm it.
 */
export function deficitGuard(p: {
  birthYear: number | null
  birthMonth?: number | null
  birthDay?: number | null
  nowMs: number
  weightKg: number
  heightCm: number | null
}): DeficitGuard {
  if (p.birthYear != null) {
    const known = p.birthMonth != null && p.birthDay != null
    if (known ? ageFrom(p, p.nowMs) < ADULT_AGE : new Date(p.nowMs).getFullYear() - p.birthYear <= ADULT_AGE) return 'minor'
  }
  if (p.heightCm != null && p.heightCm > 0 && bmi(p.weightKg, p.heightCm) < UNDERWEIGHT_BMI) return 'underweight'
  return false
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v))

export function planInputs(
  a: {
    goal: Goal | null
    weightKg: number | null
    heightCm: number | null
    desiredWeightKg: number | null
    birthYear?: number | null
    birthMonth?: number | null
    birthDay?: number | null
  },
  nowMs = Date.now(),
): PlanInputs {
  const chosen = a.goal ?? 'maintain'
  const maintain: PlanInputs = { goal: 'maintain', rateLbPerWeek: 0, targetKg: null, deficitWithheld: false }
  if (chosen === 'maintain' || a.weightKg == null) return maintain

  const weightLb = a.weightKg * LB_PER_KG
  // How far the goal weight is in the chosen direction. One that points the other way is ignored.
  const towardLb =
    a.desiredWeightKg == null ? 0 : (a.desiredWeightKg - a.weightKg) * LB_PER_KG * (chosen === 'gain' ? 1 : -1)
  const targetKg = towardLb >= GOAL_WEIGHT_THRESHOLD_LB ? a.desiredWeightKg : null

  if (chosen === 'lose' && a.birthYear != null && ageFrom(a, nowMs) < ADULT_AGE) {
    return { ...maintain, deficitWithheld: 'minor' }
  }

  if (chosen === 'lose' && a.heightCm != null) {
    const lowest = Math.min(a.weightKg, targetKg ?? a.weightKg)
    if (bmi(lowest, a.heightCm) < UNDERWEIGHT_BMI) return { ...maintain, deficitWithheld: 'underweight' }
  }

  if (chosen === 'gain') {
    // Lean-gain band from packages/goals/lifter.ts, as % of body weight per week.
    // The old 1 lb/week cap sat above it for anyone lighter than about 91 kg.
    const band = recommendedRateBand('gain')
    const lo = (band.lowPct / 100) * weightLb
    const hi = (band.highPct / 100) * weightLb
    return {
      goal: 'gain',
      rateLbPerWeek: targetKg == null ? lo : clamp(towardLb / WEEKS_TO_GOAL, lo, hi),
      targetKg,
      deficitWithheld: false,
    }
  }

  return {
    goal: 'lose',
    // No goal weight: 0.5% of body weight a week, never more than 1 lb.
    rateLbPerWeek: targetKg == null ? Math.min(1, 0.005 * weightLb) : clamp(towardLb / WEEKS_TO_GOAL, 0.25, 1),
    targetKg,
    deficitWithheld: false,
  }
}

/** The heights the app accepts, in both unit systems. The cm wheel runs 100 to 250. */
export const MIN_HEIGHT_CM = 100
export const MAX_HEIGHT_CM = 250

export const clampHeightCm = (cm: number): number => clamp(cm, MIN_HEIGHT_CM, MAX_HEIGHT_CM)

/** Energy at rest as shown: never below zero, whatever the inputs. */
export const shownBmr = (bmr: number): number => Math.max(0, bmr)
