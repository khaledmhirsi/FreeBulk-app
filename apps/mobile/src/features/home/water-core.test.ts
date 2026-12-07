import { describe, expect, it } from 'vitest'
import { nudgedWaterMl, shownWaterMl, waterBaseMl, waterGoalMl } from './water-core'

describe('waterGoalMl', () => {
  it('is 35 ml per kg, rounded to the nearest 250', () => {
    expect(waterGoalMl({ weightKg: 80, trainingDay: false })).toBe(2750)
  })
  it('adds 500 ml on a training day', () => {
    expect(waterGoalMl({ weightKg: 80, trainingDay: true })).toBe(3250)
  })
  it('never goes below 1,500 or above 4,500', () => {
    expect(waterGoalMl({ weightKg: 40, trainingDay: false })).toBe(1500)
    expect(waterGoalMl({ weightKg: 150, trainingDay: true })).toBe(4500)
  })
  it('falls back to 2,500 with no usable weight', () => {
    expect(waterGoalMl({ weightKg: null, trainingDay: false })).toBe(2500)
    expect(waterGoalMl({ weightKg: null, trainingDay: true })).toBe(3000)
    for (const weightKg of [undefined, 0, -70, NaN, Infinity]) expect(waterGoalMl({ weightKg, trainingDay: false })).toBe(2500)
  })
})

describe('waterBaseMl', () => {
  const storedOn = (date: string) => (date === '2026-12-04' ? 2000 : 0)
  it('adds a glass to the level on screen while that level is the day being written', () => {
    expect(waterBaseMl(2000, '2026-12-04', '2026-12-04', storedOn)).toBe(2000)
  })
  it('starts from the new day’s own total when the tap lands past midnight, never from yesterday’s', () => {
    expect(waterBaseMl(2000, '2026-12-04', '2026-12-05', storedOn)).toBe(0)
  })
})

describe('nudgedWaterMl', () => {
  it('writes nothing while the stored total is unknown, so a glass never replaces the logged water', () => {
    expect(nudgedWaterMl(false, 0, 250)).toBeNull()
    expect(nudgedWaterMl(false, 0, -250)).toBeNull()
  })
  it('adds or removes a glass once the total is known, never below zero', () => {
    expect(nudgedWaterMl(true, 1000, 250)).toBe(1250)
    expect(nudgedWaterMl(true, 100, -250)).toBe(0)
  })
})

describe('shownWaterMl', () => {
  it('shows an unsaved total on the day it was set for', () => {
    expect(shownWaterMl({ date: '2026-12-07', ml: 1500 }, '2026-12-07', 1250)).toBe(1500)
  })
  it('never shows one day’s unsaved total on another day, so a glass there starts from that day’s own water', () => {
    expect(shownWaterMl({ date: '2026-12-07', ml: 1500 }, '2026-12-06', 500)).toBe(500)
    expect(shownWaterMl(null, '2026-12-06', 500)).toBe(500)
  })
})
