import type { DbAdapter } from '@nutai/db-adapter'
import { addDays } from '../../data/today-core'

/**
 * Sleep: the dial's arithmetic and the one table behind it. ZERO React Native imports, so both are
 * tested under Node against the real schema.
 *
 * A time of day is minutes after midnight (0..1439). A night is stored under the local date the
 * person woke up on, as two instants.
 */

const DAY_MIN = 1440
const wrap = (min: number) => ((min % DAY_MIN) + DAY_MIN) % DAY_MIN

/** Minutes asleep from bedtime to wake time; the night may wrap past midnight. */
export function sleepMinutes(bedMin: number, wakeMin: number): number {
  return wrap(wakeMin - bedMin)
}

/** The nearest step on the dial, kept inside one day (23:58 snaps to 00:00). */
export function snapMinutes(min: number, step = 5): number {
  return wrap(Math.round(min / step) * step)
}

/** Local instants for a night that ends on `wakeDate`. Bedtime later in the day than wake time was the evening before. */
export function nightStamps(wakeDate: string, bedMin: number, wakeMin: number): { bedAt: number; wakeAt: number } {
  const [y, m, d] = wakeDate.split('-').map(Number)
  return {
    bedAt: new Date(y!, m! - 1, d! - (bedMin > wakeMin ? 1 : 0), 0, bedMin).getTime(),
    wakeAt: new Date(y!, m! - 1, d!, 0, wakeMin).getTime(),
  }
}

/** "7 h 30 min", "8 h", "45 min". */
export function formatDuration(minutes: number): string {
  const total = Math.max(0, Math.round(minutes))
  const h = Math.floor(total / 60)
  const min = total % 60
  if (h === 0) return `${min} min`
  return min === 0 ? `${h} h` : `${h} h ${min} min`
}

/** The same length for a narrow tile: "7 h 30", "8 h", "45 min". */
export function formatDurationShort(minutes: number): string {
  const total = Math.max(0, Math.round(minutes))
  const min = total % 60
  return total < 60 || min === 0 ? formatDuration(total) : `${Math.floor(total / 60)} h ${String(min).padStart(2, '0')}`
}

/** A time of day in the device's own format: "11:00 PM" or "23:00". */
export function formatClock(min: number): string {
  return new Date(2000, 0, 1, 0, min).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
}

/**
 * A touch offset from the dial's centre (screen coordinates, y down) as minutes on a 24 h dial:
 * 00:00 at the top, clockwise. Not snapped.
 */
export function angleToMinutes(dx: number, dy: number): number {
  return wrap((Math.atan2(dx, -dy) / (2 * Math.PI)) * DAY_MIN)
}

/** True when a change lands on or passes a 30 minute mark, the short way round the dial: the drag's haptic tick. */
export function crossesHalfHour(from: number, to: number): boolean {
  const end = from + (wrap(to - from + DAY_MIN / 2) - DAY_MIN / 2)
  return end > from ? Math.floor(end / 30) > Math.floor(from / 30) : Math.ceil(end / 30) < Math.ceil(from / 30)
}

/** The mean of the nights that have an entry (0 is "nothing logged"), or null when none has. */
export function averageMinutes(nights: readonly number[]): number | null {
  const logged = nights.filter((n) => n > 0)
  return logged.length ? Math.round(logged.reduce((a, b) => a + b, 0) / logged.length) : null
}

/** From here a night's bar is full indigo; below it the bar is soft. Never red: no night is a failure. */
export const FULL_NIGHT_MIN = 7 * 60
const WEEKDAY = ['S', 'M', 'T', 'W', 'T', 'F', 'S']

export interface SleepBar {
  /** The wake date. */
  date: string
  /** One-letter weekday of the wake date. */
  day: string
  minutes: number
  level: 'none' | 'soft' | 'full'
}

/** The bars for `nights` (oldest first, 0 is "no entry", as `recentSleepCore` gives them) ending on `endDate`. */
export function sleepBars(endDate: string, nights: readonly number[]): SleepBar[] {
  return nights.map((minutes, i) => {
    const date = addDays(endDate, i + 1 - nights.length)
    const [y, m, d] = date.split('-').map(Number)
    return {
      date,
      day: WEEKDAY[new Date(y!, m! - 1, d!).getDay()]!,
      minutes,
      level: minutes <= 0 ? 'none' : minutes < FULL_NIGHT_MIN ? 'soft' : 'full',
    }
  })
}

// ---------------------------------------------------------------------------
// Storage
// ---------------------------------------------------------------------------

export interface SleepNight {
  bedMin: number
  wakeMin: number
  /** Time actually asleep: the gap between the two stored instants. */
  minutes: number
}

const minuteOfDay = (ms: number) => {
  const d = new Date(ms)
  return d.getHours() * 60 + d.getMinutes()
}
const elapsed = (r: { bed_at: number; wake_at: number }) => Math.round((r.wake_at - r.bed_at) / 60_000)

/** Sets the night that ended on `wakeDate`, replacing what was there. A night with no length is refused by the table. */
export async function setSleepCore(h: DbAdapter, wakeDate: string, bedMin: number, wakeMin: number, now: number): Promise<void> {
  const { bedAt, wakeAt } = nightStamps(wakeDate, bedMin, wakeMin)
  await h.run('INSERT OR REPLACE INTO sleep_entries (local_date, bed_at, wake_at, logged_at) VALUES (?,?,?,?)', [wakeDate, bedAt, wakeAt, now])
}

export async function deleteSleepCore(h: DbAdapter, wakeDate: string): Promise<void> {
  await h.run('DELETE FROM sleep_entries WHERE local_date = ?', [wakeDate])
}

export async function sleepForCore(h: DbAdapter, wakeDate: string): Promise<SleepNight | null> {
  const r = await h.get<{ bed_at: number; wake_at: number }>('SELECT bed_at, wake_at FROM sleep_entries WHERE local_date = ?', [wakeDate])
  return r ? { bedMin: minuteOfDay(r.bed_at), wakeMin: minuteOfDay(r.wake_at), minutes: elapsed(r) } : null
}

/** Minutes asleep for each of the `days` nights ending on `endDate`, oldest first; 0 where nothing is logged. */
export async function recentSleepCore(h: DbAdapter, endDate: string, days = 7): Promise<number[]> {
  const from = addDays(endDate, 1 - days)
  const rows = await h.all<{ local_date: string; bed_at: number; wake_at: number }>(
    'SELECT local_date, bed_at, wake_at FROM sleep_entries WHERE local_date BETWEEN ? AND ?',
    [from, endDate],
  )
  const byDate = new Map(rows.map((r) => [r.local_date, elapsed(r)]))
  return Array.from({ length: days }, (_, i) => byDate.get(addDays(from, i)) ?? 0)
}
