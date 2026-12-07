import { describe, expect, it } from 'vitest'
import { foodView, keepPerVisit, mealDays, nextVisit, stripMealDays } from './food-day-core'

const C = '2026-12-06'
const D = '2026-12-07'

describe('foodView', () => {
  it('is a skeleton with nothing shown yet', () => {
    expect(foodView({ shownDate: null, wantedDate: D, failedDate: null })).toBe('skeleton')
  })
  it('is an error when the first read failed', () => {
    expect(foodView({ shownDate: null, wantedDate: D, failedDate: D })).toBe('error')
  })
  it('keeps the day on screen when a reload of it fails', () => {
    expect(foodView({ shownDate: D, wantedDate: D, failedDate: D })).toBe('day')
  })
  it('keeps the old day while the new one loads', () => {
    expect(foodView({ shownDate: C, wantedDate: D, failedDate: null })).toBe('day')
  })
  it('never shows the old day under a failed selection', () => {
    expect(foodView({ shownDate: C, wantedDate: D, failedDate: D })).toBe('error')
  })
})

describe('mealDays', () => {
  it('keeps days with a meal inside the strip', () => {
    const days = new Map([
      ['2026-12-05', { meals: 2 }],
      ['2026-12-06', { meals: 0 }],
      ['2026-11-30', { meals: 3 }],
    ])
    expect([...mealDays(days, D)]).toEqual(['2026-12-05'])
  })
})

describe('stripMealDays', () => {
  it('anchors on today, not on the selected day', () => {
    const NOW = new Date(2026, 11, 7, 19, 40).getTime()
    const days = new Map([
      ['2026-12-05', { meals: 1 }],
      ['2026-11-20', { meals: 1 }],
    ])
    // Selecting 2026-11-22 must not move the strip to that week.
    expect([...stripMealDays(days, NOW)]).toEqual(['2026-12-05'])
  })
})

describe('keepPerVisit', () => {
  it('keeps the first value, the same object, for the whole visit', () => {
    const first = { cards: [1, 2] }
    const kept = keepPerVisit(null, '1:2026-12-07', first)
    // A refresh after a log builds a new array: it must not reach the screen.
    expect(keepPerVisit(kept, '1:2026-12-07', { cards: [3] })).toBe(kept)
    expect(kept.value).toBe(first)
  })
  it('takes the new value on a new visit or another day', () => {
    const kept = keepPerVisit(null, '1:2026-12-07', { cards: [1] })
    expect(keepPerVisit(kept, '2:2026-12-07', { cards: [2] }).value).toEqual({ cards: [2] })
    expect(keepPerVisit(kept, '1:2026-12-06', { cards: [3] }).value).toEqual({ cards: [3] })
  })
})

describe('nextVisit', () => {
  it('starts a visit on the first value', () => {
    expect(nextVisit(null, 'food', 0)).toBe(1)
  })
  it('starts a visit when Food is reached from another tab', () => {
    expect(nextVisit('home', 'food', 3)).toBe(4)
  })
  it('keeps the visit on a return from a screen pushed on top (the tab never changed)', () => {
    expect(nextVisit('food', 'food', 3)).toBe(3)
  })
  it('keeps the visit while another tab is on screen', () => {
    expect(nextVisit('food', 'profile', 3)).toBe(3)
  })
})
