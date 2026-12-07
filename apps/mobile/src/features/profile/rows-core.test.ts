import { describe, expect, it } from 'vitest'
import { bodyText, eatMoreLine, exportedText, heightFromFields, onOff, shiftText, trainingText, weekdaysList, weekdaysText } from './rows-core'

const NOW = new Date(2026, 11, 7, 12).getTime() // a Monday
const DAY = 86_400_000

describe('rows-core', () => {
  it('weekdaysText', () => {
    expect(weekdaysText([1, 3, 5])).toBe('Mon Wed Fri')
    expect(weekdaysText([0, 6])).toBe('Sat Sun')
    expect(weekdaysText([])).toBe('Not set')
    expect(weekdaysText([0, 1, 2, 3, 4, 5, 6])).toBe('Every day')
  })
  it('weekdaysList', () => {
    expect(weekdaysList([1, 3, 5])).toBe('Mon, Wed, Fri')
  })
  it('trainingText', () => {
    expect(trainingText([1, 3, 5], 'intermediate')).toBe('Mon Wed Fri · Intermediate')
  })
  it('bodyText', () => {
    expect(bodyText(180, 24, false)).toBe('180 cm · 24 years')
    expect(bodyText(180, 24, true)).toBe('5 ft 11 in · 24 years')
    expect(bodyText(null, 24, false)).toBe('24 years')
  })
  it('heightFromFields', () => {
    expect(heightFromFields(false, '182', '')).toBe(182)
    expect(heightFromFields(true, '5', '11')).toBeCloseTo(180.34, 2)
    expect(heightFromFields(false, '99', '')).toBeNull()
    expect(heightFromFields(false, '18a', '')).toBeNull()
  })
  it('exportedText', () => {
    expect(exportedText(null, NOW)).toBe('No backup yet')
    expect(exportedText(NOW, NOW)).toBe('Exported today')
    expect(exportedText(NOW - DAY, NOW)).toBe('Exported Sun')
    expect(exportedText(NOW - 6 * DAY, NOW)).toBe('Exported Tue')
    expect(exportedText(NOW - 7 * DAY, NOW)).toBe('Exported 30 Nov')
  })
  it('shiftText and eatMoreLine', () => {
    expect(shiftText(2850, 2964, 2764)).toBe('Training days +114 kcal, rest days -86, same weekly total')
    const d = { weekdays: [1, 3, 5], eatMore: true, baseKcal: 2850, trainingKcal: 2964, restKcal: 2764 }
    expect(eatMoreLine(d)).toBe('Training days +114 kcal, rest days -86, same weekly total')
    expect(eatMoreLine({ ...d, eatMore: false })).toBe('Off: the same 2,850 kcal every day')
    expect(eatMoreLine({ ...d, weekdays: [] })).toBe('Pick your training days first')
    expect(eatMoreLine({ ...d, weekdays: [0, 1, 2, 3, 4, 5, 6] })).toBe('Every day is a training day, so nothing shifts')
  })
  it('onOff', () => {
    expect(onOff(true)).toBe('On')
    expect(onOff(false)).toBe('Off')
  })
})
