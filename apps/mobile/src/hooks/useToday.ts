import { useCallback, useEffect, useRef, useState } from 'react'
import { AppState } from 'react-native'
import { localDate } from '../data/date-utils'
import { onLogChanged } from '../data/events'
import { loadToday, type TodayState } from '../data/today'
import { msUntilNextLocalDay } from './local-day-core'

export type { TodayState }

/**
 * Live "today" for a screen: reloads after any log write, when the app returns
 * to the foreground (Health may have new steps), and when `date` changes.
 *
 * Remaining calories = `state.budget.targetKcal - state.totals.kcal`.
 * Show the budget breakdown (base + rollover + burned added) wherever the
 * target differs from `budget.baseKcal`, so the number is never unexplained.
 */
export function useToday(date?: string): {
  state: TodayState | null
  error: Error | null
  refresh: () => Promise<void>
} {
  const [state, setState] = useState<TodayState | null>(null)
  const [error, setError] = useState<Error | null>(null)
  const seq = useRef(0)
  const today = useLocalDate()
  const day = date ?? today

  const refresh = useCallback(async () => {
    const mine = ++seq.current
    try {
      const next = await loadToday(day)
      if (mine === seq.current) {
        setState(next)
        setError(null)
      }
    } catch (e) {
      if (mine === seq.current) setError(e as Error)
    }
  }, [day])

  useEffect(() => {
    void refresh()
    const off = onLogChanged(() => void refresh())
    const sub = AppState.addEventListener('change', (s) => {
      if (s === 'active') void refresh()
    })
    return () => {
      off()
      sub.remove()
    }
  }, [refresh])

  return { state, error, refresh }
}

/**
 * Today's local date (YYYY-MM-DD), kept current when the app comes back from
 * the background (timers do not run while suspended) and at local midnight
 * while it stays open. Derive other days with `addDays(today, n)`.
 */
export function useLocalDate(): string {
  const [today, setToday] = useState(() => localDate(Date.now()))
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined
    const tick = () => {
      setToday(localDate(Date.now()))
      clearTimeout(timer)
      // A second past midnight, so a timer that fires a touch early still lands on the new day.
      timer = setTimeout(tick, msUntilNextLocalDay(Date.now()) + 1000)
    }
    tick()
    const sub = AppState.addEventListener('change', (s) => {
      if (s === 'active') tick()
    })
    return () => {
      clearTimeout(timer)
      sub.remove()
    }
  }, [])
  return today
}
