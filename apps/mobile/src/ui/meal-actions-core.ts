import type { MealSlot } from '../data/date-utils'
import { slotTitle, SLOTS } from '../features/core/meal-slots-core'

export interface MealActionsTarget {
  id: number
  name: string
  slot: MealSlot
}

export interface MealActionsHandlers {
  move: (to: MealSlot) => void
  remove: () => void
}

export interface MealActionOption {
  label: string
  /** The meal to move to; absent on Delete. */
  slot?: MealSlot
  destructive?: boolean
}

/** "Move to" every meal but the current one, in day order, then "Delete Meal" last. */
export function mealActionOptions(current: MealSlot): MealActionOption[] {
  return [
    ...SLOTS.filter((s) => s !== current).map((s) => ({ label: `Move to ${slotTitle(s)}`, slot: s })),
    { label: 'Delete Meal', destructive: true },
  ]
}

/** Runs the option the user picked. */
export const runMealAction = (o: MealActionOption, on: MealActionsHandlers): void => (o.slot ? on.move(o.slot) : on.remove())
