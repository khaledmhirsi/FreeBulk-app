import { describe, expect, it } from 'vitest'
import { migrate } from '@nutai/db-adapter'
import { openMemoryDb } from '@nutai/db-adapter/node'
import { localDate, slotFor } from './date-utils'
import { lastSevenDays, logDayLabel, logDayLong, loggedText, logStamp, resetsLogDay, STRIP_GUARD_MS, stripTakesPress } from './log-day-core'
import { quickAddCore } from './meals-core'
import { dayTotalsCore } from './today-core'

// Friday 4 Dec 2026, 13:45 local.
const NOW = new Date(2026, 11, 4, 13, 45, 12, 345).getTime()

describe('logStamp', () => {
  it('is now when no day or today is viewed', () => {
    expect(logStamp(null, NOW)).toBe(NOW)
    expect(logStamp('2026-12-04', NOW)).toBe(NOW)
  })

  it('puts a log on the viewed past day at the current time of day, so the slot is unchanged', () => {
    const at = logStamp('2026-12-01', NOW)
    expect(localDate(at)).toBe('2026-12-01')
    expect(new Date(at).getHours()).toBe(13)
    expect(new Date(at).getMinutes()).toBe(45)
    expect(slotFor(at)).toBe(slotFor(NOW))
  })

  it('never logs into the future', () => {
    expect(logStamp('2026-12-05', NOW)).toBe(NOW)
  })

  it('a quick add while Tuesday is viewed counts in Tuesday, not today', async () => {
    const db = openMemoryDb()
    await db.exec('PRAGMA foreign_keys = ON;')
    await migrate(db, NOW)
    await quickAddCore(db, { kcal: 500, protein_g: 30 }, logStamp('2026-12-01', NOW))
    expect((await dayTotalsCore(db, '2026-12-01')).kcal).toBe(500)
    expect((await dayTotalsCore(db, '2026-12-04')).kcal).toBe(0)
  })
})

describe('telling the user the day', () => {
  it('names a past day and stays quiet for today', () => {
    expect(logDayLabel(null, '2026-12-04')).toBeNull()
    expect(logDayLabel('2026-12-04', '2026-12-04')).toBeNull()
    expect(logDayLabel('2026-12-01', '2026-12-04')).toBe('Tue, Dec 1')
    // Past midnight the label follows the new today: yesterday's "today" becomes a past day.
    expect(logDayLabel('2026-12-04', '2026-12-05')).toBe('Fri, Dec 4')
  })

  it('the Undo text names the day only when it is not today', () => {
    expect(loggedText('500 kcal', null, '2026-12-04')).toBe('Logged 500 kcal')
    expect(loggedText('500 kcal', '2026-12-01', '2026-12-04')).toBe('Logged 500 kcal to Tue, Dec 1')
  })
})

describe('lastSevenDays', () => {
  it('ends today with the oldest first, also on a Monday', () => {
    expect(lastSevenDays('2026-11-30')).toEqual([
      '2026-11-24', '2026-11-25', '2026-11-26', '2026-11-27', '2026-11-28', '2026-11-29', '2026-11-30',
    ])
  })
})

describe('resetsLogDay', () => {
  const MIN = 60_000
  it('resets only on a return from the background after a real absence', () => {
    expect(resetsLogDay('background', 'active', 6 * MIN, 'idle', false)).toBe(true)
    // The Android photo picker or a permission dialog: a short trip keeps the day.
    expect(resetsLogDay('background', 'active', 4 * MIN, 'idle', false)).toBe(false)
    // Control Centre or a system sheet: the app never left, the day stays.
    expect(resetsLogDay('inactive', 'active', 6 * MIN, 'idle', false)).toBe(false)
    expect(resetsLogDay('active', 'background', 6 * MIN, 'idle', false)).toBe(false)
  })

  it('an unlogged scan left in memory does not keep a past day: only its Review on top does', () => {
    for (const scan of ['captured', 'analyzing', 'ready']) {
      expect(resetsLogDay('background', 'active', 6 * MIN, scan, false)).toBe(true)
      expect(resetsLogDay('background', 'active', 6 * MIN, scan, true)).toBe(false)
      expect(resetsLogDay('background', 'active', 4 * MIN, scan, false)).toBe(false)
    }
    // Review showing a failure or nothing holds no meal waiting for a day.
    expect(resetsLogDay('background', 'active', 6 * MIN, 'failed', true)).toBe(true)
    expect(resetsLogDay('background', 'active', 6 * MIN, 'idle', true)).toBe(true)
  })
})

describe('the Review notice for a past day', () => {
  it('names the real day in long form, and says nothing for today', () => {
    expect(logDayLong('2026-11-29', '2026-12-05')).toBe('Sunday 29 November')
    expect(logDayLong('2026-12-05', '2026-12-05')).toBeNull()
    expect(logDayLong(null, '2026-12-05')).toBeNull()
  })
})

describe('the week strip after its screen gains focus', () => {
  it('ignores a press for the first half second, so a second tap on a closing screen cannot pick a day', () => {
    expect(STRIP_GUARD_MS).toBe(500)
    expect(stripTakesPress(1_000, 1_000)).toBe(false)
    expect(stripTakesPress(1_000, 1_499)).toBe(false)
    expect(stripTakesPress(1_000, 1_500)).toBe(true)
  })
})
