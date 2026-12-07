import { useCallback, useEffect, useRef, useState } from 'react'
import { localDate } from '../../data/date-utils'
import { db } from '../../data/repo'
import { useLocalDate } from '../../hooks/useToday'
import { haptics } from '../../ui/haptics'
import { showUndo } from '../../ui/UndoBar'
import { latestWeightKgCore } from '../coach/options-core'
import { useLogData } from '../core/useLogData'
import { dayOf, setWaterDay, setWaterToday, useGame, WATER_GLASS_ML, type GameState } from '../game'
import { nudgedWaterMl, shownWaterMl, waterBaseMl, waterGoalMl } from './water-core'

const fmt = (n: number) => Math.round(n).toLocaleString()

/** The day's water goal from the latest body weight and the day type (water-core). */
export function useWaterGoal(trainingDay: boolean): number {
  const weightKg = useLogData(
    useCallback(async () => latestWeightKgCore(await db()), []),
    null,
  )
  return waterGoalMl({ weightKg, trainingDay })
}

/**
 * A day's water and its one writer. `null`: today at the moment of the write (the "+" menu and the camera).
 * `g` stays in the result: Home reads past days' water from it. A change shows at once.
 */
export function useWaterDay(date: string | null): { g: GameState | null; total: number; nudge: (by: number) => number | null } {
  const g = useGame()
  // The day's own total, not the day the game state was read on: past midnight today's water starts empty.
  const today = useLocalDate()
  const shown = date ?? today
  const storedOn = (d: string) => Math.round(g ? dayOf(g.history, d).water_ml : 0)
  const stored = storedOn(shown)

  // A total a button set that the stored total has not caught up with yet, and the day it belongs to.
  const [local, setLocal] = useState<{ date: string; ml: number } | null>(null)
  const writes = useRef(0)
  const total = shownWaterMl(local, shown, stored)

  // Every write reloads the game state: once the last one has, the stored total is the truth again.
  useEffect(() => {
    if (writes.current === 0) setLocal(null)
  }, [g, shown])

  /** One glass more or less, or null (and nothing written) while the stored total is unknown. */
  const nudge = (by: number): number | null => {
    const now = Date.now()
    const writeDate = date ?? localDate(now)
    const next = nudgedWaterMl(g != null, waterBaseMl(total, shown, writeDate, storedOn), by)
    if (next === null) {
      showUndo('Couldn’t add water')
      return null
    }
    // Only the day on screen shows the new total; a write that lands on another day leaves it alone.
    if (writeDate === shown) setLocal({ date: writeDate, ml: next })
    writes.current++
    void setWaterDay(writeDate, next, now)
      .catch(() => {
        setLocal((l) => (l?.date === writeDate ? null : l))
        showUndo('Couldn’t save your water. Nothing changed.')
      })
      .finally(() => {
        writes.current--
      })
    return next
  }
  return { g, total, nudge }
}

/** Today's water: the "+" menu, the camera and Home. */
export function useWaterToday(): ReturnType<typeof useWaterDay> {
  return useWaterDay(null)
}

/** The "+" menu's Add Water: a glass for today, with a bar to see it and undo it (the bar also announces it). */
export function useAddGlass(): () => void {
  const { nudge } = useWaterToday()
  return () => {
    const next = nudge(WATER_GLASS_ML)
    if (next === null) return
    haptics.lightTap()
    // The total the glass was added to (today's, even just past midnight); never below zero, so this is exact.
    const prev = next - WATER_GLASS_ML
    showUndo(`Added a glass. ${fmt(next)} ml today`, () => setWaterToday(prev))
  }
}
