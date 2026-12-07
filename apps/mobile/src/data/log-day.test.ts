import { afterEach, describe, expect, it } from 'vitest'
import { localDate } from './date-utils'
import { logDay, loggedMessage, logNow, setLogDay } from './log-day'
import { addDays } from './today-core'

afterEach(() => setLogDay(null))

describe('the viewed-day holder', () => {
  it('stamps logs on the day Summary shows and names it, until it is cleared', () => {
    const twoBack = addDays(localDate(Date.now()), -2)
    setLogDay(twoBack)
    expect(logDay()).toBe(twoBack)
    expect(localDate(logNow())).toBe(twoBack)
    expect(loggedMessage('Eggs')).toMatch(/^Logged Eggs to .+/)

    setLogDay(null)
    const before = Date.now()
    expect(logNow()).toBeGreaterThanOrEqual(before)
    expect(loggedMessage('Eggs')).toBe('Logged Eggs')
  })
})
