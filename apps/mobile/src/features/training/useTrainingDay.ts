import { useCallback, useEffect, useRef, useState } from 'react'
import { AppState } from 'react-native'
import { emitLogChanged, onLogChanged } from '../../data/events'
import { db, loadPreferences, localDate, putSetting } from '../../data/repo'
import { healthIfOn, healthTrainingInput } from '../../data/today'
import { trainingDayCore, trainingDayKey, type TrainingDay } from './training-core'

/**
 * Today's training-day state, live: reloads after any log write (a logged
 * workout makes today a training day) and when the app returns to the
 * foreground (the date may have changed).
 *
 * `day.adjustedKcal` is the target today's budget should be measured against.
 */
export function useTrainingDay(): {
  day: TrainingDay | null
  /** Set today's type by hand. A logged workout still wins; this beats an Apple Health workout. */
  setTraining: (isTraining: boolean) => Promise<void>
} {
  const [day, setDay] = useState<TrainingDay | null>(null)
  const seq = useRef(0)

  const refresh = useCallback(async () => {
    const mine = ++seq.current
    try {
      const now = Date.now()
      const date = localDate(now)
      const health = await healthIfOn(date, now, await loadPreferences())
      const next = await trainingDayCore(await db(), date, healthTrainingInput(health))
      if (mine === seq.current) setDay(next)
    } catch {
      // Keep the last good state; the next log event retries.
    }
  }, [])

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

  const setTraining = useCallback(async (isTraining: boolean) => {
    await putSetting(trainingDayKey(localDate(Date.now())), isTraining ? '1' : '0')
    // Changes the label only (calories follow the usual weekdays); the event refreshes the cards.
    emitLogChanged('preference')
  }, [])

  return { day, setTraining }
}
