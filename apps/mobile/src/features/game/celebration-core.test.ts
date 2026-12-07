import { describe, expect, it } from 'vitest'
import { celebrationLine, shouldCelebrate } from './celebration-core'

const base = { date: '2026-12-06', isToday: true, proteinBefore: 120, proteinAfter: 160, target: 150, celebratedOn: '' }

describe('shouldCelebrate', () => {
  it('fires when today crosses the target', () => expect(shouldCelebrate(base)).toBe(true))
  it('fires once per day', () => expect(shouldCelebrate({ ...base, celebratedOn: base.date })).toBe(false))
  it('ignores other days', () => expect(shouldCelebrate({ ...base, isToday: false })).toBe(false))
  it('needs a target', () => expect(shouldCelebrate({ ...base, target: null })).toBe(false))
  it('does not fire when already reached before', () =>
    expect(shouldCelebrate({ ...base, proteinBefore: 150, proteinAfter: 170 })).toBe(false))
  it('uses the app rounding: 149.6 of 150 is reached', () =>
    expect(shouldCelebrate({ ...base, proteinBefore: 140, proteinAfter: 149.6 })).toBe(true))
})

describe('celebrationLine', () => {
  it('is short for a first day', () => {
    expect(celebrationLine(0)).toBe('Protein hit.')
    expect(celebrationLine(1)).toBe('Protein hit.')
  })
  it('counts days in a row', () => expect(celebrationLine(5)).toBe('Protein hit. 5 days in a row.'))
})
