/**
 * The day a log lands on. Logging while a past day is shown on Summary puts the
 * meal on that day at the current time of day (so the slot is the one the clock
 * gives), and the user is told which day. Today, no day, or a future day means now.
 * Pure: the holder for the viewed day is log-day.ts.
 */
import { localDate } from './date-utils'
import { addDays } from './today-core'

export function logStamp(viewedDate: string | null, now: number): number {
  if (!viewedDate || viewedDate >= localDate(now)) return now
  const [y, m, d] = viewedDate.split('-').map(Number)
  const t = new Date(now)
  const at = new Date(y!, m! - 1, d!, t.getHours(), t.getMinutes(), t.getSeconds(), t.getMilliseconds()).getTime()
  // A clock change can push that time of day off the date: fall back to that day's noon.
  return localDate(at) === viewedDate ? at : new Date(y!, m! - 1, d!, 12).getTime()
}

/** "Tue, Dec 1" when a log would go to a past day, null for today. */
export function logDayLabel(viewedDate: string | null, today: string): string | null {
  if (!viewedDate || viewedDate >= today) return null
  const [y, m, d] = viewedDate.split('-').map(Number)
  return new Date(y!, m! - 1, d!, 12).toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' })
}

/** "Sunday 29 November" for the Review notice when a log would go to a past day, null for today. */
export function logDayLong(viewedDate: string | null, today: string): string | null {
  if (!viewedDate || viewedDate >= today) return null
  const [y, m, d] = viewedDate.split('-').map(Number)
  const at = new Date(y!, m! - 1, d!, 12)
  return `${at.toLocaleDateString([], { weekday: 'long' })} ${d} ${at.toLocaleDateString([], { month: 'long' })}`
}

/** The Undo bar text after a log: "Logged X", plus the day when it is not today. */
export function loggedText(what: string, viewedDate: string | null, today: string): string {
  const day = logDayLabel(viewedDate, today)
  return day ? `Logged ${what} to ${day}` : `Logged ${what}`
}

/** How long the app must be away before Summary returns to today. */
export const LOG_DAY_RESET_MS = 5 * 60_000

/**
 * Back from the background after a real absence, Summary returns to today and the
 * viewed day is cleared, so a log in a later session never lands on a stale past day.
 * A short trip keeps it: on Android the photo picker and permission dialogs send the
 * app to the background. A meal on the Review screen keeps it too, but only while
 * Review is the screen on top: a scan closed without logging stays in memory, and
 * must not hold a past day for every later log.
 * "inactive" alone (Control Centre, a system sheet) keeps it. Reminder taps and deep
 * links clear the day themselves.
 */
export function resetsLogDay(prev: string, next: string, awayMs: number, scanPhase: string, reviewOnTop: boolean): boolean {
  if (prev !== 'background' || next !== 'active' || awayMs < LOG_DAY_RESET_MS) return false
  return !(reviewOnTop && (scanPhase === 'captured' || scanPhase === 'analyzing' || scanPhase === 'ready'))
}

/** How long the week strip ignores presses after its screen gains focus. */
export const STRIP_GUARD_MS = 500

/** A second tap on a closing screen's top-left button lands where the strip's leftmost day now is: not a pick. */
export function stripTakesPress(focusedAt: number, now: number): boolean {
  return now - focusedAt >= STRIP_GUARD_MS
}

/** The week strip: the last seven days ending today, oldest first. */
export function lastSevenDays(today: string): string[] {
  return Array.from({ length: 7 }, (_, i) => addDays(today, i - 6))
}
