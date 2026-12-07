import { useSyncExternalStore } from 'react'
import { logDay, subscribeLogDay } from '../data/log-day'
import { logDayLabel } from '../data/log-day-core'
import { useLocalDate } from './useToday'

/** "Tue, Dec 1" while a past day is the target of a meal log, else null. Follows the date past midnight. */
export function useLogDayLabel(): string | null {
  return logDayLabel(useSyncExternalStore(subscribeLogDay, logDay), useLocalDate())
}
