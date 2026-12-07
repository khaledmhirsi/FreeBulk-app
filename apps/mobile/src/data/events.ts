/**
 * One in-process signal: "something that changes today's numbers was written".
 *
 * Widgets, HealthKit sync and any open screen listen here instead of each write
 * site knowing who cares. Pure TypeScript so the *-core modules stay testable
 * under Node.
 */

/**
 * 'draft' = a scan's pending row changed (started, failed, discarded). It moves
 * pendingCount but not a single logged number, so Health sync and reminders
 * ignore it — a reminder replan mid-scan could pop the permission prompt.
 * 'habit' = a game-layer write (water, creatine tick or tracking, a finished
 * lesson). Home, widgets and the game cards refresh; Health sync and reminders ignore it.
 */
export type LogChange = 'meal' | 'draft' | 'exercise' | 'weight' | 'goal' | 'preference' | 'reset' | 'restore' | 'habit'

type Listener = (change: LogChange) => void

const listeners = new Set<Listener>()

export function onLogChanged(cb: Listener): () => void {
  listeners.add(cb)
  return () => {
    listeners.delete(cb)
  }
}

/**
 * One read per change. Screens that reload on the same signal ask for the same thing at the same
 * moment (three tabs, the widget and the coach all want today's numbers), so they share one read.
 * A read is reused only until the next change (`emitLogChanged` drops them all) and only for a
 * second, so a write never gets an answer from before it. Whatever else the answer depends on
 * (the day asked for, the day it is) goes in `key`.
 */
const reads = new Map<string, { at: number; read: Promise<unknown> }>()

export function sharedRead<T>(key: string, now: number, read: () => Promise<T>): Promise<T> {
  const hit = reads.get(key)
  if (hit && now >= hit.at && now - hit.at <= 1000) return hit.read as Promise<T>
  const entry = { at: now, read: read() }
  reads.set(key, entry)
  return entry.read
}

export function emitLogChanged(change: LogChange): void {
  reads.clear()
  for (const cb of listeners) {
    try {
      cb(change)
    } catch {
      // A broken listener (say, a widget reload failing) must never fail the write
      // that triggered it — the user's log is already committed.
    }
  }
}
