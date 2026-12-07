import { describe, expect, it } from 'vitest'
import { addDays } from '../data/today-core'
import { localDate } from '../data/date-utils'
import { msUntilNextLocalDay } from './local-day-core'

describe('msUntilNextLocalDay', () => {
  // Late evening, just after midnight, and the spring-forward / fall-back days of both hemispheres.
  const instants = [
    new Date(2026, 10, 27, 23, 59, 30).getTime(),
    new Date(2026, 10, 28, 0, 0, 1).getTime(),
    new Date(2026, 2, 8, 12).getTime(),
    new Date(2026, 2, 29, 1, 30).getTime(),
    new Date(2026, 3, 5, 1, 30).getTime(),
    new Date(2026, 8, 27, 1, 30).getTime(),
    new Date(2026, 9, 25, 12).getTime(),
  ]

  it.each(instants)('lands exactly on the next local day (%s)', (now) => {
    const ms = msUntilNextLocalDay(now)
    expect(ms).toBeGreaterThan(0)
    expect(localDate(now + ms - 1)).toBe(localDate(now))
    expect(localDate(now + ms)).toBe(addDays(localDate(now), 1))
  })
})
