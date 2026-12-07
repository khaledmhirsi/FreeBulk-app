import type { Goal } from '@nutai/goals'

/**
 * The onboarding questions, in order, as data.
 *
 * Keeping the order in one place is what makes the progress bar honest: every
 * screen derives its position from this array, so adding or removing a screen
 * can never leave the bar lying.
 *
 * Welcome comes before these and the plan after; the plan's button lands on
 * Summary. Photo-scan setup lives in Profile and on the scan screens' "Configure
 * API Key" path; Apple Health and reminders are asked from Profile, never here.
 * 'about' is sex and birth date; 'body' is height and weight.
 */
export const FLOW = ['goal', 'about', 'body', 'workouts', 'desired-weight'] as const

export type Step = (typeof FLOW)[number]

/** Maintaining has no goal weight to ask for, so that step drops out of the order and the count. */
export function flowFor(goal: Goal | null): readonly Step[] {
  return goal === 'maintain' ? FLOW.filter((s) => s !== 'desired-weight') : FLOW
}

export function totalSteps(goal: Goal | null): number {
  return flowFor(goal).length
}

export function stepIndex(step: Step, goal: Goal | null): number {
  return flowFor(goal).indexOf(step) + 1
}

export function nextRoute(step: Step, goal: Goal | null): string {
  const flow = flowFor(goal)
  const next = flow[flow.indexOf(step) + 1]
  return next ? `/onboarding/${next}` : '/onboarding/plan'
}
