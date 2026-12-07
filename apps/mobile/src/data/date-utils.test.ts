import { describe, expect, it } from 'vitest'
import { stampSlot } from './date-utils'

const DINNER_TIME = new Date(2026, 11, 7, 19, 40).getTime()

describe('stampSlot', () => {
  it('takes the clock slot, unflagged, when nothing was chosen', () => {
    expect(stampSlot(DINNER_TIME, null)).toEqual({ meal_slot: 'dinner', slot_chosen: 0 })
  })
  it('takes the chosen slot, flagged', () => {
    expect(stampSlot(DINNER_TIME, 'lunch')).toEqual({ meal_slot: 'lunch', slot_chosen: 1 })
  })
})
