import type { Goal } from '@nutai/goals'

/**
 * The caption under a calorie number, worded for the goal.
 *
 * Gaining: the target is something to reach, so it reads "to go" and reaching
 * it is the success state. Cutting or maintaining: "left", and going over is
 * stated as a plain fact with no judgement word attached. The reassurance about
 * the weekly average is added only when the caller knows it to be true.
 */
export interface GoalCaption {
  text: string
  /** 'success' only for a gain goal that reached its target. Never a warning tone. */
  tone: 'neutral' | 'success'
}

const kcal = (n: number) => `${Math.round(Math.abs(n)).toLocaleString('en-US')} kcal`

export function calorieCaption(input: {
  goalType: Goal
  /** Target minus eaten. Negative when over. */
  remainingKcal: number
  /** True only when the 7-day average is at or under target. Omit when unknown. */
  weeklyAverageOnTrack?: boolean | undefined
}): GoalCaption {
  const remaining = Math.round(input.remainingKcal)

  if (input.goalType === 'gain') {
    return remaining > 0
      ? { text: `${kcal(remaining)} to go`, tone: 'neutral' }
      : { text: 'Target reached', tone: 'success' }
  }

  if (remaining >= 0) return { text: `${kcal(remaining)} left`, tone: 'neutral' }
  return {
    text: `${kcal(remaining)} over today${input.weeklyAverageOnTrack === true ? ', weekly average still on track' : ''}`,
    tone: 'neutral',
  }
}
