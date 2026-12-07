import { describe, expect, it } from 'vitest'
import { birthDateFrom, daysInMonth } from './birth-date-core'

const min = new Date(1930, 0, 1)
const max = new Date(2012, 5, 15)

describe('birth date core', () => {
  it('knows month lengths', () => {
    expect(daysInMonth(2024, 2)).toBe(29)
    expect(daysInMonth(2023, 2)).toBe(28)
    expect(daysInMonth(2025, 4)).toBe(30)
    expect(daysInMonth(2025, 12)).toBe(31)
  })
  it('cuts the day to the month and holds the date in range', () => {
    expect(birthDateFrom({ day: 31, month: 2, year: 2001 }, min, max)).toEqual(new Date(2001, 1, 28))
    expect(birthDateFrom({ day: 20, month: 6, year: 2012 }, min, max)).toEqual(max)
    expect(birthDateFrom({ day: 1, month: 1, year: 1900 }, min, max)).toEqual(min)
    expect(birthDateFrom({ day: 9, month: 3, year: 2003 }, min, max)).toEqual(new Date(2003, 2, 9))
  })
})
