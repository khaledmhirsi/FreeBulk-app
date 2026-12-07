import { describe, expect, it } from 'vitest'
import {
  advanceLedger,
  backoff,
  COPY,
  DAILY_CAP,
  GRACE_MIN,
  parseLedger,
  PAUSE_AFTER,
  planReminders,
  PROTEIN_COPY,
  REDUCE_AFTER,
  unansweredInARow,
  WEEKLY_CAP,
  type SentReminder,
} from './plan-core'

const at = (day: number, h: number, m = 0) => new Date(2026, 9, day, h, m).getTime()
// Oct 16, 10:00 local
const NOW = at(16, 10)

/** Lunch at ~12:30 on the given days of October. */
const lunches = (days: number[]) => days.map((d, i) => at(d, 12, 20 + i * 5))

describe('usual times', () => {
  const plan = (mealTimes: number[]) =>
    planReminders({ now: NOW, mealTimes, loggedSlotsToday: new Set<string>(), enabled: true, suppressNudges: false })

  it('needs at least 4 distinct days before a slot counts', () => {
    expect(plan(lunches([13, 14, 15]))).toEqual([])
    expect(plan(lunches([12, 13, 14, 15]))).not.toEqual([])
  })

  it('ignores history older than the window', () => {
    expect(plan(lunches([1, 2, 3, 15]))).toEqual([])
  })
})

describe('planReminders', () => {
  const base = { now: NOW, mealTimes: lunches([12, 13, 14, 15]), loggedSlotsToday: new Set<string>(), enabled: true, suppressNudges: false }

  it('fires after the usual time today and tomorrow', () => {
    const plan = planReminders(base)
    expect(plan.map((p) => p.id)).toEqual(['2026-10-16:lunch', '2026-10-17:lunch'])
    const usual = 12 * 60 + 28 // median of 12:20, 12:25, 12:30, 12:35
    expect(new Date(plan[0]!.fireAt).getHours() * 60 + new Date(plan[0]!.fireAt).getMinutes()).toBe(usual + GRACE_MIN)
  })

  // A 25-hour day (DST ends) in this zone, if it has one: now + 24 h from its first hour is still that day.
  const longDay = Array.from({ length: 366 }, (_, i) => new Date(2026, 0, 1 + i)).find(
    (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1).getTime() - d.getTime() > 24 * 3_600_000,
  )
  it.skipIf(!longDay)('plans tomorrow as the next local date across a DST change (run under TZ=Pacific/Auckland)', () => {
    const d = longDay!
    const now = new Date(d.getFullYear(), d.getMonth(), d.getDate(), 0, 30).getTime()
    const meals = [4, 3, 2, 1].map((back) => new Date(d.getFullYear(), d.getMonth(), d.getDate() - back, 12, 30).getTime())
    const plan = planReminders({ ...base, now, mealTimes: meals })
    const next = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1, 12)
    const iso = (x: Date) => `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`
    expect(plan.map((p) => p.id)).toEqual([`${iso(d)}:lunch`, `${iso(next)}:lunch`])
  })

  it('skips today once the slot is logged', () => {
    const plan = planReminders({ ...base, loggedSlotsToday: new Set(['lunch']) })
    expect(plan.map((p) => p.id)).toEqual(['2026-10-17:lunch'])
  })

  it('is silent when off or when a professional is guiding the user', () => {
    expect(planReminders({ ...base, enabled: false })).toEqual([])
    expect(planReminders({ ...base, suppressNudges: true })).toEqual([])
  })

  it('respects quiet hours', () => {
    const lateSnacks = [12, 13, 14, 15].map((d) => at(d, 21, 50))
    expect(planReminders({ ...base, mealTimes: lateSnacks })).toEqual([])
  })

  it('never scolds', () => {
    for (const r of planReminders(base)) expect(r.body).not.toMatch(/forgot|missed|streak|don.t/i)
  })
})

describe('reminder governance', () => {
  const HOUR = 3_600_000
  /** Breakfast ~8:00, lunch ~12:30 and dinner ~19:00 on each of the given days. */
  const threeMeals = (days: number[]) => days.flatMap((d) => [at(d, 8), at(d, 12, 30), at(d, 19)])
  const base = {
    now: at(16, 6),
    mealTimes: threeMeals([10, 11, 12, 13, 14, 15]),
    loggedSlotsToday: new Set<string>(),
    enabled: true,
    suppressNudges: false,
  }
  const sentAt = (...times: number[]): SentReminder[] => times.map((fireAt) => ({ fireAt, slot: 'lunch' as const }))
  const onDay = <T extends { id: string }>(plan: T[], day: string) => plan.filter((p) => p.id.startsWith(day))

  it('caps a day at DAILY_CAP even when three slots have a habit', () => {
    const plan = planReminders(base)
    expect(onDay(plan, '2026-10-16')).toHaveLength(DAILY_CAP)
    expect(onDay(plan, '2026-10-17')).toHaveLength(DAILY_CAP)
  })

  it('counts reminders already sent today against today\'s cap', () => {
    const now = at(16, 14)
    const plan = planReminders({ ...base, now, mealTimes: threeMeals([10, 11, 12, 13, 14, 15]).concat(at(16, 13)), sent: sentAt(at(16, 8, 45), at(16, 13, 15)) })
    expect(onDay(plan, '2026-10-16')).toHaveLength(0)
    expect(onDay(plan, '2026-10-17')).toHaveLength(DAILY_CAP)
  })

  it('caps any 7 days at WEEKLY_CAP', () => {
    // Nine sent this week, each answered by a meal within the hour, so only the cap is in play.
    const fired = [10, 11, 12, 13, 14].flatMap((d) => [at(d, 7, 30), at(d, 12)]).slice(0, WEEKLY_CAP - 1)
    const plan = planReminders({ ...base, sent: sentAt(...fired) })
    expect(plan).toHaveLength(1)
  })

  it('rotates the line so consecutive days differ, and never repeats across slots', () => {
    const bodies = new Set<string>()
    let previous = ''
    for (let d = 16; d < 22; d++) {
      const first = planReminders({ ...base, now: at(d, 6), mealTimes: threeMeals([d - 6, d - 5, d - 4, d - 3, d - 2, d - 1]) })[0]!
      expect(first.body).not.toBe(previous)
      previous = first.body
      bodies.add(first.body)
    }
    expect(bodies.size).toBeGreaterThanOrEqual(3)
    const all = Object.values(COPY).flat()
    expect(new Set(all).size).toBe(all.length)
    for (const lines of Object.values(COPY)) expect(lines.length).toBeGreaterThanOrEqual(3)
  })

  it('says how much protein is left, for today only, and only when it is worth saying', () => {
    const plan = planReminders({ ...base, proteinLeft_g: 62 })
    const today = onDay(plan, '2026-10-16')
    for (const r of today) expect(r.body).toMatch(/60 g of protein/)
    for (const r of onDay(plan, '2026-10-17')) expect(r.body).not.toMatch(/protein/)
    for (const r of planReminders({ ...base, proteinLeft_g: 8 })) expect(r.body).not.toMatch(/protein/)
    for (const r of planReminders({ ...base, proteinLeft_g: -20 })) expect(r.body).not.toMatch(/protein/)
  })

  it('uses no loss or guilt language in any line', () => {
    for (const line of [...Object.values(COPY).flat(), ...PROTEIN_COPY]) {
      expect(line).not.toMatch(/forgot|miss|streak|don.t|lose|losing|behind|fail|should|haven.t|still haven|last chance|hurry/i)
    }
  })

  it('counts reminders in a row with no meal logged in the window after them', () => {
    const now = at(16, 6)
    const sent = sentAt(at(13, 13), at(14, 13), at(15, 13))
    expect(unansweredInARow(sent, [], now)).toBe(3)
    // A meal an hour after the newest one answers it.
    expect(unansweredInARow(sent, [at(15, 14)], now)).toBe(0)
    // A meal eight hours later does not answer it, but the one before was answered.
    expect(unansweredInARow(sent, [at(14, 14), at(15, 21)], now)).toBe(1)
    // A reminder still inside its window is not judged yet.
    expect(unansweredInARow(sentAt(at(16, 5)), [], now)).toBe(0)
  })

  it('reduces to one a day, then pauses, then resumes a week later', () => {
    const quiet = (n: number) => sentAt(...Array.from({ length: n }, (_, i) => at(15, 20) - i * 5 * HOUR))
    const now = at(16, 6)
    expect(backoff(quiet(REDUCE_AFTER - 1), [], now)).toBe('normal')
    expect(backoff(quiet(REDUCE_AFTER), [], now)).toBe('reduced')
    expect(backoff(quiet(PAUSE_AFTER), [], now)).toBe('paused')

    const reduced = planReminders({ ...base, mealTimes: base.mealTimes.filter((t) => t < at(14, 0)), sent: quiet(REDUCE_AFTER) })
    expect(onDay(reduced, '2026-10-16')).toHaveLength(1)
    expect(onDay(reduced, '2026-10-17')).toHaveLength(1)

    expect(planReminders({ ...base, mealTimes: base.mealTimes.filter((t) => t < at(14, 0)), sent: quiet(PAUSE_AFTER) })).toEqual([])
    // Eight days on, those reminders are forgotten.
    expect(backoff(quiet(PAUSE_AFTER), [], at(24, 6))).toBe('normal')
  })

  it('a meal logged after a reminder ends the back-off', () => {
    const sent = sentAt(at(13, 13), at(14, 13), at(15, 13))
    expect(backoff(sent, [at(15, 13, 40)], at(16, 6))).toBe('normal')
  })
})

describe('reminder ledger', () => {
  const r = (fireAt: number) => ({ id: 'x', slot: 'lunch' as const, fireAt, title: '', body: '' })

  it('moves what came due into sent and remembers the new plan', () => {
    const now = at(16, 14)
    const first = advanceLedger({ planned: [], sent: [] }, [r(at(16, 13)), r(at(17, 13))], at(16, 10))
    expect(first.sent).toEqual([])
    const second = advanceLedger(first, [r(at(17, 13))], now)
    expect(second.sent).toEqual([{ fireAt: at(16, 13), slot: 'lunch' }])
    expect(second.planned).toEqual([{ fireAt: at(17, 13), slot: 'lunch' }])
    // Replanning again does not count the same reminder twice.
    expect(advanceLedger(second, [r(at(17, 13))], now + 60_000).sent).toHaveLength(1)
  })

  it('a reminder replaced before its time was never sent', () => {
    const first = advanceLedger({ planned: [], sent: [] }, [r(at(16, 13))], at(16, 10))
    // Lunch got logged at 12:00: the replan drops it.
    const second = advanceLedger(first, [], at(16, 12))
    expect(advanceLedger(second, [], at(16, 14)).sent).toEqual([])
  })

  it('forgets after two weeks and survives a corrupt row', () => {
    const old = { planned: [], sent: [{ fireAt: at(1, 13), slot: 'lunch' as const }] }
    expect(advanceLedger(old, [], at(16, 14)).sent).toEqual([])
    expect(parseLedger('not json')).toEqual({ planned: [], sent: [] })
    expect(parseLedger(null)).toEqual({ planned: [], sent: [] })
    expect(parseLedger(JSON.stringify(old))).toEqual(old)
  })
})
