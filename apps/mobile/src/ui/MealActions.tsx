import { ActionSheetIOS } from 'react-native'
import { mealActionOptions, runMealAction, type MealActionsHandlers, type MealActionsTarget } from './meal-actions-core'

/** iOS: the system action sheet. The Android file has the same exports. */
export function openMealActions(meal: MealActionsTarget, on: MealActionsHandlers): void {
  const options = mealActionOptions(meal.slot)
  ActionSheetIOS.showActionSheetWithOptions(
    {
      title: meal.name,
      options: [...options.map((o) => o.label), 'Cancel'],
      destructiveButtonIndex: options.findIndex((o) => o.destructive),
      cancelButtonIndex: options.length,
    },
    (i) => {
      const o = options[i]
      if (o) runMealAction(o, on)
    },
  )
}

/** The system sheet needs no host. */
export function MealActionsHost(): null {
  return null
}
