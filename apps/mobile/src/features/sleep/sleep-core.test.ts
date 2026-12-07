import { beforeEach, describe, expect, it } from 'vitest'
import { migrate, type DbAdapter } from '@nutai/db-adapter'
import { openMemoryDb } from '@nutai/db-adapter/node'
import {
  angleToMinutes,
  averageMinutes,
  crossesHalfHour,
  deleteSleepCore,
  formatDuration,
  formatDurationShort,
  nightStamps,
  recentSleepCore,
  setSleepCore,
  sleepForCore,
  sleepBars,
  sleepMinutes,
  snapMinutes,
} from './sleep-core'

describe('sleepMinutes', () => {
  it('measures a night that wraps past midnight', () => {
    expect(sleepMinutes(23 * 60, 7 * 60)).toBe(480)
    expect(sleepMinutes(22 * 60 + 30, 6 * 60 + 15)).toBe(465)
  })
  it('measures a night that starts after midnight', () => {
    expect(sleepMinutes(1 * 60, 9 * 60)).toBe(480)
  })
  it('is zero when both times are the same', () => {
    expect(sleepMinutes(420, 420)).toBe(0)
  })
})

describe('snapMinutes', () => {
  it('goes to the nearest step', () => {
    expect(snapMinutes(7)).toBe(5)
    expect(snapMinutes(8)).toBe(10)
    expect(snapMinutes(20, 15)).toBe(15)
  })
  it('wraps into one day', () => {
    expect(snapMinutes(1438)).toBe(0)
    expect(snapMinutes(-3)).toBe(1435)
    expect(snapMinutes(1445)).toBe(5)
  })
})

describe('nightStamps', () => {
  it('puts bedtime on the day before when the night crosses midnight', () => {
    expect(nightStamps('2026-12-05', 23 * 60, 7 * 60)).toEqual({
      bedAt: new Date(2026, 11, 4, 23, 0).getTime(),
      wakeAt: new Date(2026, 11, 5, 7, 0).getTime(),
    })
  })
  it('keeps bedtime on the wake date when it is after midnight', () => {
    expect(nightStamps('2026-12-05', 1 * 60, 9 * 60)).toEqual({
      bedAt: new Date(2026, 11, 5, 1, 0).getTime(),
      wakeAt: new Date(2026, 11, 5, 9, 0).getTime(),
    })
  })
  it('crosses a month boundary', () => {
    expect(nightStamps('2026-12-01', 22 * 60 + 30, 6 * 60 + 15).bedAt).toBe(new Date(2026, 10, 30, 22, 30).getTime())
  })
})

describe('formatDuration', () => {
  it('reads as hours and minutes', () => {
    expect(formatDuration(450)).toBe('7 h 30 min')
    expect(formatDuration(480)).toBe('8 h')
    expect(formatDuration(45)).toBe('45 min')
    expect(formatDuration(0)).toBe('0 min')
  })
  it('drops "min" after the hours for a narrow tile', () => {
    expect(formatDurationShort(450)).toBe('7 h 30')
    expect(formatDurationShort(485)).toBe('8 h 05')
    expect(formatDurationShort(480)).toBe('8 h')
    expect(formatDurationShort(45)).toBe('45 min')
  })
})

describe('angleToMinutes', () => {
  it('reads a 24 h dial with midnight at the top, clockwise', () => {
    expect(angleToMinutes(0, -1)).toBeCloseTo(0, 6)
    expect(angleToMinutes(1, 0)).toBeCloseTo(360, 6)
    expect(angleToMinutes(0, 1)).toBeCloseTo(720, 6)
    expect(angleToMinutes(-1, 0)).toBeCloseTo(1080, 6)
  })
  it('stays inside one day just left of the top', () => {
    const m = angleToMinutes(-0.001, -1)
    expect(m).toBeGreaterThan(1439)
    expect(m).toBeLessThan(1440)
  })
})

describe('crossesHalfHour', () => {
  it('ticks when a change lands on or passes a 30 minute mark, either way', () => {
    expect(crossesHalfHour(25, 30)).toBe(true)
    expect(crossesHalfHour(30, 35)).toBe(false)
    expect(crossesHalfHour(35, 30)).toBe(true)
    expect(crossesHalfHour(30, 25)).toBe(false)
    expect(crossesHalfHour(25, 40)).toBe(true)
  })
  it('ticks across midnight', () => {
    expect(crossesHalfHour(1435, 0)).toBe(true)
    expect(crossesHalfHour(5, 1435)).toBe(true)
    expect(crossesHalfHour(0, 1435)).toBe(false)
  })
})

describe('sleepBars', () => {
  // 2026-12-06 is a Sunday: the week ends on it, oldest night first.
  const week = [0, 6 * 60 + 59, 7 * 60, 9 * 60, 30, 0, 8 * 60]
  it('labels the seven nights by the weekday they ended on, oldest first', () => {
    const bars = sleepBars('2026-12-06', week)
    expect(bars.map((b) => b.date)).toEqual(['2026-11-30', '2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04', '2026-12-05', '2026-12-06'])
    expect(bars.map((b) => b.day)).toEqual(['M', 'T', 'W', 'T', 'F', 'S', 'S'])
  })
  it('is soft under 7 h, full from 7 h, and empty with no entry', () => {
    expect(sleepBars('2026-12-06', week).map((b) => b.level)).toEqual(['none', 'soft', 'full', 'full', 'soft', 'none', 'full'])
  })
  it('keeps the minutes for the bar height', () => {
    expect(sleepBars('2026-12-06', week).map((b) => b.minutes)).toEqual(week)
  })
})

describe('averageMinutes', () => {
  it('averages only the nights that have an entry', () => {
    expect(averageMinutes([0, 480, 0, 420, 0, 0, 396])).toBe(432)
  })
  it('is null when nothing is logged', () => {
    expect(averageMinutes([0, 0, 0])).toBeNull()
    expect(averageMinutes([])).toBeNull()
  })
})

describe('sleep storage', () => {
  let db: DbAdapter
  const DAY = '2026-12-05'

  beforeEach(async () => {
    db = openMemoryDb()
    await migrate(db, 1)
  })

  it('has no night until one is set', async () => {
    expect(await sleepForCore(db, DAY)).toBeNull()
  })

  it('saves a night under the date the person woke up on', async () => {
    await setSleepCore(db, DAY, 23 * 60, 7 * 60 + 30, 99)
    expect(await sleepForCore(db, DAY)).toEqual({ bedMin: 23 * 60, wakeMin: 7 * 60 + 30, minutes: 510 })
    expect(await db.all('SELECT local_date, bed_at, wake_at, logged_at FROM sleep_entries')).toEqual([
      { local_date: DAY, bed_at: new Date(2026, 11, 4, 23, 0).getTime(), wake_at: new Date(2026, 11, 5, 7, 30).getTime(), logged_at: 99 },
    ])
  })

  it('replaces the night when it is set again: one row per date', async () => {
    await setSleepCore(db, DAY, 23 * 60, 7 * 60, 1)
    await setSleepCore(db, DAY, 1 * 60, 9 * 60 + 15, 2)
    expect(await sleepForCore(db, DAY)).toEqual({ bedMin: 60, wakeMin: 555, minutes: 495 })
    expect(await db.all('SELECT local_date FROM sleep_entries')).toHaveLength(1)
  })

  it('refuses a night with no length and keeps what was there', async () => {
    await setSleepCore(db, DAY, 23 * 60, 7 * 60, 1)
    await expect(setSleepCore(db, DAY, 420, 420, 2)).rejects.toThrow()
    expect(await sleepForCore(db, DAY)).toMatchObject({ minutes: 480 })
  })

  it('deletes one night and leaves the others', async () => {
    await setSleepCore(db, DAY, 23 * 60, 7 * 60, 1)
    await setSleepCore(db, '2026-12-04', 22 * 60, 6 * 60, 1)
    await deleteSleepCore(db, DAY)
    expect(await sleepForCore(db, DAY)).toBeNull()
    expect(await sleepForCore(db, '2026-12-04')).toMatchObject({ minutes: 480 })
  })

  it('lists the last nights oldest first, with zero where nothing is logged', async () => {
    await setSleepCore(db, DAY, 23 * 60, 7 * 60, 1)
    await setSleepCore(db, '2026-12-03', 0, 6 * 60 + 30, 1)
    await setSleepCore(db, '2026-11-28', 22 * 60, 6 * 60, 1) // outside the seven days
    expect(await recentSleepCore(db, DAY)).toEqual([0, 0, 0, 0, 390, 0, 480])
    expect(await recentSleepCore(db, DAY, 3)).toEqual([390, 0, 480])
  })
})
