import { describe, expect, it } from 'vitest'
import { calorieCaption } from './goal-copy'

describe('calorieCaption', () => {
  it('counts a gain goal up to the target, and reaching it is the success state', () => {
    expect(calorieCaption({ goalType: 'gain', remainingKcal: 620 })).toEqual({ text: '620 kcal to go', tone: 'neutral' })
    expect(calorieCaption({ goalType: 'gain', remainingKcal: 0 })).toEqual({ text: 'Target reached', tone: 'success' })
    expect(calorieCaption({ goalType: 'gain', remainingKcal: -240 })).toEqual({ text: 'Target reached', tone: 'success' })
  })

  it('says "left" for a cut and for maintenance', () => {
    expect(calorieCaption({ goalType: 'lose', remainingKcal: 1250.4 }).text).toBe('1,250 kcal left')
    expect(calorieCaption({ goalType: 'maintain', remainingKcal: 0 }).text).toBe('0 kcal left')
  })

  it('states an over day plainly, and reassures only when told it is true', () => {
    expect(calorieCaption({ goalType: 'lose', remainingKcal: -180 }).text).toBe('180 kcal over today')
    expect(calorieCaption({ goalType: 'lose', remainingKcal: -180, weeklyAverageOnTrack: false }).text).toBe('180 kcal over today')
    expect(calorieCaption({ goalType: 'lose', remainingKcal: -180, weeklyAverageOnTrack: true })).toEqual({
      text: '180 kcal over today, weekly average still on track',
      tone: 'neutral',
    })
  })

  it('never says "budget" or scolds', () => {
    for (const goalType of ['gain', 'lose', 'maintain'] as const) {
      for (const remainingKcal of [-900, -1, 0, 1, 900]) {
        expect(calorieCaption({ goalType, remainingKcal }).text).not.toMatch(/budget|exceed|missed|too much|fail/i)
      }
    }
  })
})
