import { useFocusEffect } from 'expo-router'
import { useCallback, useSyncExternalStore } from 'react'
import { AppState } from 'react-native'
import { reviewOnTop, setLogDay } from '../data/log-day'
import { resetsLogDay } from '../data/log-day-core'
import { setLogSlot } from '../data/log-slot'
import { addDays } from '../data/today-core'
import { getPhase } from '../scan/store'
import { useLocalDate } from './useToday'

/**
 * The day the week strip has selected, as days back from today (0 is today). One value for the
 * whole app: Home, Food and Workouts all show it, so picking a day on one shows it on the others.
 * An offset, not a date: past midnight "yesterday" stays yesterday and today stays today.
 */
let offset = 0
const listeners = new Set<() => void>()

function select(next: number): void {
  if (next === offset) return
  offset = next
  for (const l of listeners) l()
}

/** "Log to Today" on Review: the strip shows today and the next log goes there. */
export function selectToday(): void {
  select(0)
  setLogDay(null)
}

function subscribe(cb: () => void): () => void {
  listeners.add(cb)
  return () => {
    listeners.delete(cb)
  }
}

// Back from a real absence: the strip shows today again and the viewed day is cleared, whichever
// screen is on top, so a log in a later session goes to today (see resetsLogDay).
let prev = AppState.currentState as string
let leftAt = Date.now()
AppState.addEventListener('change', (next) => {
  if (next === 'background') leftAt = Date.now()
  if (resetsLogDay(prev, next, Date.now() - leftAt, getPhase().kind, reviewOnTop())) {
    selectToday()
    setLogSlot(null)
  }
  prev = next
})

/**
 * The selected day for a screen that shows the week strip. While that screen has focus, a log
 * started from it goes to the selected day (see log-day.ts).
 */
export function useSelectedDay(): { today: string; offset: number; date: string; select: (offset: number) => void } {
  // Refreshed on resume and at midnight: a date worked out once kept yesterday after an overnight suspend.
  const today = useLocalDate()
  const current = useSyncExternalStore(subscribe, () => offset)
  const date = addDays(today, current)
  useFocusEffect(
    useCallback(() => {
      setLogDay(current === 0 ? null : date)
      setLogSlot(null)
    }, [current, date]),
  )
  return { today, offset: current, date, select }
}
