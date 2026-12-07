import { describe, expect, it } from 'vitest'
import { FLOW, flowFor, nextRoute, stepIndex, totalSteps } from './flow'

/** The routes a user pushes from welcome to the plan; the native stack pops them in reverse on back. */
function walk(goal: 'gain' | 'lose' | 'maintain'): string[] {
  const seen = ['/onboarding', `/onboarding/${flowFor(goal)[0]}`]
  for (const step of flowFor(goal)) seen.push(nextRoute(step, goal))
  return seen
}

describe('onboarding flow', () => {
  it('asks five questions, goal first, with sex and birth date merged and height and weight merged', () => {
    expect(FLOW).toEqual(['goal', 'about', 'body', 'workouts', 'desired-weight'])
    for (const merged of ['sex', 'birth', 'height', 'weight']) {
      expect(FLOW as readonly string[]).not.toContain(merged)
    }
  })

  it('keeps setup and permission screens out of the blocking path', () => {
    for (const cut of ['provider', 'apikey', 'health', 'notifications', 'rollover', 'professional']) {
      expect(FLOW as readonly string[]).not.toContain(cut)
    }
  })

  it('is seven screens for gain or lose and six for maintain, welcome to plan', () => {
    expect(walk('gain')).toEqual([
      '/onboarding',
      '/onboarding/goal',
      '/onboarding/about',
      '/onboarding/body',
      '/onboarding/workouts',
      '/onboarding/desired-weight',
      '/onboarding/plan',
    ])
    expect(walk('lose')).toEqual(walk('gain'))
    expect(walk('maintain')).toEqual([
      '/onboarding',
      '/onboarding/goal',
      '/onboarding/about',
      '/onboarding/body',
      '/onboarding/workouts',
      '/onboarding/plan',
    ])
  })

  it('pushes every screen exactly once, so back from each step lands on the one before it', () => {
    for (const goal of ['gain', 'lose', 'maintain'] as const) {
      const stack = walk(goal)
      expect(new Set(stack).size).toBe(stack.length)
      flowFor(goal).forEach((step, i) => {
        expect(stack[stack.indexOf(`/onboarding/${step}`) - 1]).toBe(i === 0 ? '/onboarding' : `/onboarding/${flowFor(goal)[i - 1]}`)
      })
    }
  })

  it('skips the goal weight when maintaining, and counts one step fewer', () => {
    expect(flowFor('maintain')).not.toContain('desired-weight')
    expect(nextRoute('workouts', 'maintain')).toBe('/onboarding/plan')
    expect(totalSteps('maintain')).toBe(FLOW.length - 1)
    expect(nextRoute('workouts', 'lose')).toBe('/onboarding/desired-weight')
  })

  it('keeps the progress bar truthful', () => {
    expect(stepIndex('goal', null)).toBe(1)
    expect(stepIndex('about', 'gain')).toBe(2)
    expect(stepIndex('body', 'maintain')).toBe(3)
    expect(stepIndex('desired-weight', 'gain')).toBe(totalSteps('gain'))
    expect(stepIndex('workouts', 'maintain')).toBe(totalSteps('maintain'))
  })
})
