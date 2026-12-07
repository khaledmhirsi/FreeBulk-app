import type { MealSlot } from './date-utils'

/**
 * A one-shot "log to this slot" choice, like log-day.ts: every meal writer reads it, stamps the
 * row with it (slot_chosen), then clears it. It also clears when a day tab gains focus.
 */
let chosen: MealSlot | null = null
const listeners = new Set<() => void>()

export function setLogSlot(slot: MealSlot | null): void {
  if (slot === chosen) return
  chosen = slot
  for (const l of listeners) l()
}

export const logSlot = (): MealSlot | null => chosen

export function subscribeLogSlot(cb: () => void): () => void {
  listeners.add(cb)
  return () => {
    listeners.delete(cb)
  }
}
