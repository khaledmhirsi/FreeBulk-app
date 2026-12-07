import { describe, expect, it } from 'vitest'
import type { MealSummary } from '../../data/repo'
import { addLabel, groupBySlot, slotOf, slotOverride, slotTitle, SLOTS } from './meal-slots-core'

const at = (h: number, m = 0) => new Date(2026, 11, 6, h, m).getTime()
const meal = (id: number, over: Partial<MealSummary> = {}): MealSummary => ({
  id,
  loggedAt: at(9),
  localDate: '2026-12-06',
  mealSlot: 'breakfast',
  photoUri: null,
  analysisStatus: 'logged',
  engineId: 'quick-add',
  calories: 400,
  protein_g: 30,
  itemCount: 1,
  title: `Meal ${id}`,
  ...over,
})

describe('groupBySlot', () => {
  it('always gives the four slots in day order, empty ones included', () => {
    const out = groupBySlot([])
    expect(out.map((s) => s.slot)).toEqual(['breakfast', 'lunch', 'dinner', 'snack'])
    expect(SLOTS).toHaveLength(4)
    expect(out.every((s) => s.meals.length === 0 && s.protein_g === 0 && s.calories === 0)).toBe(true)
  })

  it('puts each meal in its slot, oldest first, and sums protein and calories', () => {
    const out = groupBySlot([meal(2, { loggedAt: at(10) }), meal(1, { loggedAt: at(8), protein_g: 42, calories: 650 }), meal(3, { mealSlot: 'dinner', loggedAt: at(19) })])
    expect(out[0]!.meals.map((m) => m.id)).toEqual([1, 2])
    expect(out[0]).toMatchObject({ protein_g: 72, calories: 1050 })
    expect(out[2]!.meals.map((m) => m.id)).toEqual([3])
  })

  it('a meal with no slot goes where its time puts it', () => {
    const out = groupBySlot([meal(1, { mealSlot: null, loggedAt: at(13) }), meal(2, { mealSlot: null, loggedAt: at(22) })])
    expect(out[1]!.meals.map((m) => m.id)).toEqual([1])
    expect(out[3]!.meals.map((m) => m.id)).toEqual([2])
  })

  it('a scan that is not logged yet is shown in its slot but not counted', () => {
    const out = groupBySlot([meal(1), meal(2, { analysisStatus: 'failed', protein_g: 99, calories: 999 })])
    expect(out[0]!.meals).toHaveLength(2)
    expect(out[0]).toMatchObject({ protein_g: 30, calories: 400 })
  })
})

describe('slotTitle and slotOf', () => {
  it('titles the four slots', () => {
    expect(SLOTS.map(slotTitle)).toEqual(['Breakfast', 'Lunch', 'Dinner', 'Snacks'])
  })

  it('a meal with no slot logged at 08:00 is breakfast', () => {
    expect(slotOf(meal(1, { mealSlot: null, loggedAt: at(8) }))).toBe('breakfast')
  })
})

describe('slotOverride', () => {
  // Monday 7 Dec 2026, 19:40: the clock's meal is dinner.
  const NOW = new Date(2026, 11, 7, 19, 40).getTime()

  it('sets no override when the chosen meal is the one the clock picks', () => {
    expect(slotOverride('dinner', NOW)).toBeNull()
  })

  it('keeps any other meal as the override', () => {
    expect(slotOverride('lunch', NOW)).toBe('lunch')
    expect(slotOverride('breakfast', NOW)).toBe('breakfast')
    expect(slotOverride('snack', NOW)).toBe('snack')
  })
})

describe('addLabel', () => {
  it('names the meal on an empty slot', () => {
    expect(SLOTS.map((s) => addLabel(s, true))).toEqual(['Add breakfast', 'Add lunch', 'Add dinner', 'Add snack'])
  })

  it('stays "Add" on a slot with food', () => {
    expect(addLabel('lunch', false)).toBe('Add')
  })
})
