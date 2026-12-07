import { useEffect, useState } from 'react'
import { AppState } from 'react-native'
import { emitLogChanged, onLogChanged } from '../../data/events'
import { db } from '../../data/repo'
import { deleteSleepCore, recentSleepCore, setSleepCore, sleepForCore, type SleepNight } from './sleep-core'

/** The data side of sleep: the writes, the reads and the two hooks the dial, the chart and Home's tile use. */

// Like water, a sleep write is a 'habit' change: Home and the widgets refresh; Health sync and reminders ignore it.
const changed = () => emitLogChanged('habit')

/** Sets the night that ended on `wakeDate` (the dial's release). Times are minutes after midnight. */
export async function setSleep(wakeDate: string, bedMin: number, wakeMin: number, now = Date.now()): Promise<void> {
  await setSleepCore(await db(), wakeDate, bedMin, wakeMin, now)
  changed()
}

export async function deleteSleep(wakeDate: string): Promise<void> {
  await deleteSleepCore(await db(), wakeDate)
  changed()
}

export const sleepFor = async (wakeDate: string): Promise<SleepNight | null> => sleepForCore(await db(), wakeDate)

export const recentSleep = async (endDate: string, days = 7): Promise<number[]> => recentSleepCore(await db(), endDate, days)

/** A read that reloads on the signals the water hook uses: any log change, and on return to the app. */
function useSleepRead<T>(read: (date: string) => Promise<T>, date: string): T | undefined {
  const [state, setState] = useState<{ date: string; value: T }>()
  useEffect(() => {
    let alive = true
    const refresh = () =>
      void read(date).then(
        (value) => {
          if (alive) setState({ date, value })
        },
        // A failed read leaves the last good value on screen.
        () => undefined,
      )
    refresh()
    const off = onLogChanged(refresh)
    const sub = AppState.addEventListener('change', (s) => {
      if (s === 'active') refresh()
    })
    return () => {
      alive = false
      off()
      sub.remove()
    }
  }, [read, date])
  // Another day's answer is never shown as this day's.
  return state?.date === date ? state.value : undefined
}

/** The night that ended on `wakeDate`: null when nothing is logged, undefined until the first read lands. */
export const useSleep = (wakeDate: string): SleepNight | null | undefined => useSleepRead(sleepFor, wakeDate)

/** Minutes asleep for the seven nights ending on `endDate`, oldest first. */
export const useRecentSleep = (endDate: string): number[] | undefined => useSleepRead(recentSleep, endDate)
