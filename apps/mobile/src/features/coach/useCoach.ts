import { useCallback, useEffect, useRef, useState } from 'react'
import { AppState } from 'react-native'
import { onLogChanged } from '../../data/events'
import { useLocalDate } from '../../hooks/useToday'
import { loadCoach, onPinsChanged, type CoachState } from './coach'

/**
 * Live coach state: reloads after any log write, after a pin change, and when the app returns to
 * the foreground (the hour, and so the meals left, has moved on).
 */
export function useCoach(): CoachState | null {
  const [state, setState] = useState<CoachState | null>(null)
  const seq = useRef(0)
  // Next Up ranks against today's remaining macros, so a new day reloads it.
  const date = useLocalDate()

  const refresh = useCallback(async () => {
    const mine = ++seq.current
    try {
      const next = await loadCoach()
      if (mine === seq.current) setState(next)
    } catch {
      // Keep the last good state; the next log event retries.
    }
  }, [])

  useEffect(() => {
    void refresh()
    const off = onLogChanged(() => void refresh())
    const offPins = onPinsChanged(() => void refresh())
    const sub = AppState.addEventListener('change', (s) => {
      if (s === 'active') void refresh()
    })
    return () => {
      off()
      offPins()
      sub.remove()
    }
  }, [refresh, date])

  return state
}
