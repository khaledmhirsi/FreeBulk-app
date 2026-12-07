import { useEffect, useState } from 'react'
import { AppState } from 'react-native'
import { onLogChanged } from '../../data/events'
import { useLocalDate } from '../../hooks/useToday'

/**
 * Data a section reads for itself: loaded once when it mounts, then again after every log change
 * and on return to the app. `load` must be stable (wrap it in useCallback).
 *
 * Not on focus: a tab that comes back shows what it already has, at once. What is on screen stays
 * there while a reload runs, and a failed read keeps it.
 */
export function useLogData<T>(load: () => Promise<T>, initial: T): T {
  const [data, setData] = useState(initial)
  // "Already logged today" and the like move at midnight, so a new day reloads.
  const date = useLocalDate()
  useEffect(() => {
    let alive = true
    let seq = 0
    const run = () => {
      const mine = ++seq
      void load().then(
        (next) => {
          // An older read that lands late never replaces a newer one.
          if (alive && mine === seq) setData(next)
        },
        () => undefined,
      )
    }
    run()
    const off = onLogChanged(run)
    const sub = AppState.addEventListener('change', (s) => {
      if (s === 'active') run()
    })
    return () => {
      alive = false
      off()
      sub.remove()
    }
  }, [load, date])
  return data
}
