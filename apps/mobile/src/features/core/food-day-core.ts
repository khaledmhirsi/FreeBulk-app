import { localDate } from '../../data/date-utils'
import { lastSevenDays } from '../../data/log-day-core'

export type FoodView = 'skeleton' | 'error' | 'day'

/** What Food shows: the day on screen stays while the wanted one loads, and is never shown under another day's failure. */
export function foodView(i: { shownDate: string | null; wantedDate: string; failedDate: string | null }): FoodView {
  if (i.shownDate === i.wantedDate) return 'day'
  if (i.failedDate === i.wantedDate) return 'error'
  return i.shownDate === null ? 'skeleton' : 'day'
}

/** Days in the strip's seven with a logged meal: the green dots. */
export function mealDays(days: ReadonlyMap<string, { meals: number }>, today: string): Set<string> {
  return new Set(lastSevenDays(today).filter((d) => (days.get(d)?.meals ?? 0) > 0))
}

/** The dots under the strip: the strip always ends today, whichever day is selected. */
export function stripMealDays(days: ReadonlyMap<string, { meals: number }>, now: number): Set<string> {
  return mealDays(days, localDate(now))
}

/**
 * The first value seen for `key` (`${visit}:${date}`), the same object for as long as the key holds:
 * a refresh after a log builds new cards, and Eat Again must not swap them under the user's thumb.
 */
export function keepPerVisit<T>(kept: { key: string; value: T } | null, key: string, next: T): { key: string; value: T } {
  return kept?.key === key ? kept : { key, value: next }
}

/**
 * The visit number after the last tab changed: arriving on Food from another tab, or first, starts a
 * new visit. Coming back from a screen pushed on top (camera, a meal) leaves the tab on Food: same visit.
 */
export function nextVisit(prevTab: string | null, nextTab: string | null, visit: number): number {
  return nextTab === 'food' && prevTab !== 'food' ? visit + 1 : visit
}
