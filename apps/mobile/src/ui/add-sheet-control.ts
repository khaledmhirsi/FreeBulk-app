import { router, useFocusEffect } from 'expo-router'
import { useCallback, useLayoutEffect, useState } from 'react'
import { slotFor, type MealSlot } from '../data/date-utils'
import { logNow } from '../data/log-day'
import { setLogSlot } from '../data/log-slot'
import { slotOverride } from '../features/core/meal-slots-core'
import { canDescribeWithAi } from '../scan/orchestrator'

let showSheet: ((slot: MealSlot) => void) | null = null
// The key read takes a moment; a second tap inside it must not push a second camera.
let pressing = false

/**
 * What a tap on a "+" does. With a meal ("Add lunch"): the Add sheet with that meal chosen.
 * Without: the camera with photo scan set up, else the Add sheet at the clock's meal.
 * A screen with no sheet of its own gets the camera, which offers every other way to log.
 */
export function openAddMenu(slot?: MealSlot) {
  if (slot && showSheet) return showSheet(slot)
  if (pressing) return
  pressing = true
  void canDescribeWithAi()
    .catch(() => false)
    .then((hasKey) => {
      if (hasKey || !showSheet) {
        // A meal chosen earlier (an Add sheet closed by a non-food action) must not follow into this scan.
        setLogSlot(null)
        router.push('/camera')
      } else showSheet(slotFor(logNow()))
    })
    .finally(() => {
      pressing = false
    })
}

/** An AddSheet's props for the screen on screen: every screen that mounts one gets openAddMenu while it has focus. */
export function useAddSheet(): { open: boolean; slot: MealSlot; onClose: () => void } {
  const [open, setOpen] = useState(false)
  const [slot, setSlot] = useState<MealSlot>('breakfast')
  useFocusEffect(
    useCallback(() => {
      const show = (s: MealSlot) => {
        setSlot(s)
        setOpen(true)
      }
      showSheet = show
      return () => {
        if (showSheet === show) showSheet = null
      }
    }, []),
  )
  return { open, slot, onClose: useCallback(() => setOpen(false), []) }
}

/** The sheet's Meal choice: reset to `slot` on each open, and each choice is the next meal log's slot. */
export function useMealChoice(open: boolean, slot: MealSlot): [MealSlot, (s: MealSlot) => void] {
  const [chosen, setChosen] = useState(slot)
  useLayoutEffect(() => {
    if (!open) return
    setChosen(slot)
    setLogSlot(slotOverride(slot, logNow()))
  }, [open, slot])
  const choose = (s: MealSlot) => {
    setChosen(s)
    setLogSlot(slotOverride(s, logNow()))
  }
  return [chosen, choose]
}
