import { slotFor, type MealSlot } from '../../data/date-utils'
import type { MealSummary } from '../../data/repo'
import { isOpenDraft } from '../../scan/scan-seq-core'

export const SLOTS = ['breakfast', 'lunch', 'dinner', 'snack'] as const
export type Slot = MealSlot

export interface SlotGroup {
  slot: Slot
  /** Oldest first, scans that are not logged included. */
  meals: MealSummary[]
  /** Logged meals only: a scan that is not logged is not counted yet. */
  protein_g: number
  calories: number
}

export const slotOf = (m: MealSummary): Slot => {
  const s = m.mealSlot ?? slotFor(m.loggedAt)
  return (SLOTS as readonly string[]).includes(s) ? (s as Slot) : (slotFor(m.loggedAt) as Slot)
}

const TITLES: Record<Slot, string> = { breakfast: 'Breakfast', lunch: 'Lunch', dinner: 'Dinner', snack: 'Snacks' }
export const slotTitle = (slot: Slot): string => TITLES[slot]

/** The Add sheet's choice as a log-slot override: none when it is the meal the clock picks for `at` anyway. */
export const slotOverride = (chosen: Slot, at: number): Slot | null => (chosen === slotFor(at) ? null : chosen)

/** A slot row's add button: "Add lunch" on an empty slot, "Add" on one with food. */
export const addLabel = (slot: Slot, empty: boolean): string => (empty ? `Add ${slot}` : 'Add')

/** The day's meals in the four slots, always all four, in day order. */
export function groupBySlot(meals: MealSummary[]): SlotGroup[] {
  const groups = SLOTS.map((slot): SlotGroup => ({ slot, meals: [], protein_g: 0, calories: 0 }))
  for (const m of [...meals].sort((a, b) => a.loggedAt - b.loggedAt)) {
    const g = groups[SLOTS.indexOf(slotOf(m))]!
    g.meals.push(m)
    if (!isOpenDraft(m.analysisStatus)) {
      g.protein_g += m.protein_g
      g.calories += m.calories
    }
  }
  return groups
}
