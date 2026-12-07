import { setLogDay } from '../src/data/log-day'

/**
 * Every deep link (freebulk://camera, /describe, /quick-add, ...) passes here first.
 * A log opened from outside the app goes to today, never to a past day Summary still shows.
 */
export function redirectSystemPath({ path }: { path: string; initial: boolean }): string {
  setLogDay(null)
  return path
}
