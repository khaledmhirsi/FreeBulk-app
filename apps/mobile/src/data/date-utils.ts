/**
 * Local-date and meal-slot helpers.
 *
 * ZERO React Native imports, deliberately — same reasoning as backup-core.ts.
 * repo.ts re-exports these for its existing callers; manual-food.ts imports
 * them from here directly rather than from repo.ts, so it never pulls in
 * repo.ts's `expo-sqlite`/`../db/expo-adapter` imports and can run under bare
 * Node in the test suite.
 */

export function localDate(ms: number): string {
  // Local, not UTC. An 11pm meal must not migrate to tomorrow, and a user who
  // flies must not have yesterday's log rewritten under them.
  const d = new Date(ms)
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${y}-${m}-${day}`
}

/** Local hour → slot. Deterministic, editable later; never inferred by a model. */
export function slotFor(ms: number): MealSlot {
  const h = new Date(ms).getHours()
  if (h < 11) return 'breakfast'
  if (h < 16) return 'lunch'
  if (h < 21) return 'dinner'
  return 'snack'
}

export type MealSlot = 'breakfast' | 'lunch' | 'dinner' | 'snack'

export const isMealSlot = (s: unknown): s is MealSlot => s === 'breakfast' || s === 'lunch' || s === 'dinner' || s === 'snack'

/** The slot a new meal row gets: the chosen one (flagged), else the clock's. */
export function stampSlot(at: number, chosen: string | null): { meal_slot: string; slot_chosen: 0 | 1 } {
  return chosen ? { meal_slot: chosen, slot_chosen: 1 } : { meal_slot: slotFor(at), slot_chosen: 0 }
}

/** "Monday" for a YYYY-MM-DD day, read at noon so no time zone shift moves it. */
export const weekdayName = (date: string): string => new Date(`${date}T12:00:00`).toLocaleDateString([], { weekday: 'long' })
