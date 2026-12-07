import { describe, expect, it } from 'vitest'
import type { Rested } from './muscle-map-core'
import { FIRST_SCREEN, firstScreenSpare, keepAboveSheet, mapCardState, replayDays, restDays, sessionsThisWeek, sheetHeight, sheetShows } from './map-card-core'
import { newDraft } from './workout-core'

const base = { draft: null, rested: [] as Rested[], hasHistory: true, mode: 'last' as const, isolated: null }
const r = (region: Rested['region'], days: number): Rested => ({ region, days })

describe('mapCardState', () => {
  it('resumes a draft with its exercise count', () => {
    const draft = { ...newDraft('Push', 0), exercises: [{}, {}, {}] as never }
    const s = mapCardState({ ...base, draft, rested: [r('forearms', 9)] })
    expect(s).toMatchObject({ startTitle: 'Resume Workout · 3 exercises', showPickOwn: false, showRepeatLast: false, blink: [] })
  })
  it('starts from the muscles rested longest', () => {
    const s = mapCardState({ ...base, rested: [r('forearms', 9), r('abs', 9)] })
    expect(s).toMatchObject({
      startTitle: 'Start',
      startLabel: 'Start with Forearms, 9 days and Abs, 9 days, rested longest',
      showPickOwn: true,
      blink: ['forearms', 'abs'],
      emptyLine: null,
    })
  })
  it('names three, then counts the rest; 1 day is singular', () => {
    const five = [r('forearms', 9), r('abs', 9), r('biceps', 5), r('calves', 4), r('glutes', 3)]
    const s = mapCardState({ ...base, rested: five })
    expect(s.startLabel).toBe('Start with Forearms, 9 days, Abs, 9 days, Biceps, 5 days and 2 more, rested longest')
    expect(s.blink).toHaveLength(5)
    expect(mapCardState({ ...base, rested: [r('abs', 1)] }).startLabel).toBe('Start with Abs, 1 day, rested longest')
  })
  it('does not blink in week mode or with a muscle isolated', () => {
    const rested = [r('abs', 9)]
    expect(mapCardState({ ...base, rested, mode: 'week' }).blink).toEqual([])
    expect(mapCardState({ ...base, rested, isolated: 'abs' }).blink).toEqual([])
  })
  it('says what the map is for when there is nothing yet', () => {
    expect(mapCardState({ ...base, hasHistory: false })).toMatchObject({
      startTitle: 'Start Workout',
      showPickOwn: false,
      emptyLine: 'Your trained muscles light up here.',
    })
    expect(mapCardState(base).emptyLine).toBeNull()
  })
})

describe('the week', () => {
  // 2026-12-09 is a Wednesday: the strip is Thu..Wed, so Mon, Tue and Wed count (0 + 1 + 1), Thu to Sun do not.
  const week = [1, 2, 0, 0, 0, 1, 1]
  it('sums only this week, Monday on', () => {
    expect(sessionsThisWeek(week, '2026-12-09')).toBe(2)
  })
  it('marks past zero days, never today, and none without history', () => {
    expect([...restDays(week, '2026-12-09', true)].sort()).toEqual(['2026-12-05', '2026-12-06', '2026-12-07'])
    expect(restDays([0, 0, 0, 0, 0, 0, 0], '2026-12-09', false).size).toBe(0)
    expect(restDays([1, 1, 1, 1, 1, 1, 0], '2026-12-09', true).size).toBe(0)
  })
})

describe('first screen budget', () => {
  it('leaves room on both platforms', () => {
    expect(firstScreenSpare('ios')).toBeGreaterThanOrEqual(12)
    expect(firstScreenSpare('android')).toBeGreaterThanOrEqual(12)
    expect(FIRST_SCREEN.ios.figures).toBe(286)
    expect(FIRST_SCREEN.ios.weekStrip).toBe(75)
    expect(FIRST_SCREEN.android.weekStrip).toBe(77)
    expect(firstScreenSpare('ios')).toBe(24)
    expect(firstScreenSpare('android')).toBe(56)
  })
})

describe('isolate sheet', () => {
  it('is at most 48% of the screen', () => {
    expect(sheetHeight(852)).toBe(408)
    expect(sheetHeight(915)).toBe(439)
  })
  it('scrolls just enough to keep the muscle 12 pt above the sheet, and never up', () => {
    // Sheet top at 852 - 408 = 444; a calf bottom at 600 needs 600 - 432 = 168 pt.
    expect(keepAboveSheet(600, 444)).toBe(168)
    expect(keepAboveSheet(432, 444)).toBe(0)
    expect(keepAboveSheet(200, 444)).toBe(0)
  })
})

describe('replayDays', () => {
  it('paints Monday to today, one index a step', () => {
    expect(replayDays('2026-11-30')).toEqual([0])
    expect(replayDays('2026-12-02')).toEqual([0, 1, 2])
    expect(replayDays('2026-12-06')).toEqual([0, 1, 2, 3, 4, 5, 6])
  })
})

describe('sheetShows', () => {
  it('is one sheet: the info, else the isolated muscle, else none', () => {
    expect(sheetShows(null, false)).toBeNull()
    expect(sheetShows('quads', false)).toBe('muscle')
    expect(sheetShows(null, true)).toBe('info')
    expect(sheetShows('quads', true)).toBe('info')
  })
})
