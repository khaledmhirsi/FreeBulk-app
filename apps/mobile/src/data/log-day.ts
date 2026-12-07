import { localDate } from './date-utils'
import { loggedText, logStamp } from './log-day-core'

/**
 * The day on screen that a log goes to: Home, Food and Workouts set it to the day the week strip
 * has selected (null for today, see useSelectedDay); the other tabs, deep links, reminder
 * taps and a return after a long absence clear it (see resetsLogDay). Every meal writer
 * stamps with `logNow()`.
 */
let viewed: string | null = null
const listeners = new Set<() => void>()

export function setLogDay(date: string | null): void {
  if (date === viewed) return
  viewed = date
  for (const l of listeners) l()
}

export const logDay = (): string | null => viewed

export function subscribeLogDay(cb: () => void): () => void {
  listeners.add(cb)
  return () => {
    listeners.delete(cb)
  }
}

/** The timestamp for a meal logged now: the viewed past day at this time of day, else now. */
export const logNow = (): number => logStamp(viewed, Date.now())

/** "Logged X", naming the day when it is not today. */
export const loggedMessage = (what: string): string => loggedText(what, viewed, localDate(Date.now()))

/** Whether the Review screen is the screen on top (it says so on focus and blur). */
let reviewing = false
export const setReviewOnTop = (on: boolean): void => {
  reviewing = on
}
export const reviewOnTop = (): boolean => reviewing
