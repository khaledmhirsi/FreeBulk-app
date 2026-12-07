import { describe, expect, it, vi } from 'vitest'
import { mealActionOptions, runMealAction } from './meal-actions-core'

describe('mealActionOptions', () => {
  it('leaves the current meal out, keeps day order, ends with Delete Meal', () => {
    expect(mealActionOptions('breakfast').map((o) => o.label)).toEqual(['Move to Lunch', 'Move to Dinner', 'Move to Snacks', 'Delete Meal'])
    expect(mealActionOptions('lunch').map((o) => o.label)).toEqual(['Move to Breakfast', 'Move to Dinner', 'Move to Snacks', 'Delete Meal'])
    expect(mealActionOptions('snack').map((o) => o.label)).toEqual(['Move to Breakfast', 'Move to Lunch', 'Move to Dinner', 'Delete Meal'])
  })

  it('marks only Delete Meal destructive', () => {
    const o = mealActionOptions('dinner')
    expect(o.filter((x) => x.destructive).map((x) => x.label)).toEqual(['Delete Meal'])
  })

  it('runs move with the slot and remove for Delete', () => {
    const on = { move: vi.fn(), remove: vi.fn() }
    const [first, ...rest] = mealActionOptions('breakfast')
    runMealAction(first!, on)
    expect(on.move).toHaveBeenCalledWith('lunch')
    runMealAction(rest[rest.length - 1]!, on)
    expect(on.remove).toHaveBeenCalledTimes(1)
  })
})
