import { useEffect, useSyncExternalStore } from 'react'
import { onLogChanged } from '../../data/events'
import { putSetting, setting } from '../../data/repo'
import { parseDraft, type WorkoutDraft } from './workout-core'

/**
 * The workout in progress.
 *
 * One small store, like the scan's: the screens read it with `useWorkoutDraft` and every change
 * goes through `editDraft` with one of workout-core's pure steps. Every change is also written as
 * JSON to one settings row, so leaving the screen, a phone call or the app being killed loses
 * nothing: the next read finds the workout where it was.
 */

const DRAFT_KEY = 'workout.draft'

/** Undefined until the stored workout has been read; null when there is none. */
let draft: WorkoutDraft | null | undefined
let reading: Promise<void> | null = null
/** Writes go one after another, so the last change is the one that stays stored. */
let writing: Promise<void> = Promise.resolve()
const listeners = new Set<() => void>()

function set(next: WorkoutDraft | null | undefined): void {
  draft = next
  for (const l of listeners) l()
}

function store(next: WorkoutDraft | null): void {
  set(next)
  const json = next ? JSON.stringify(next) : ''
  // A failed write keeps the workout on screen; the next change writes the whole of it again.
  writing = writing.then(() => putSetting(DRAFT_KEY, json)).catch(() => undefined)
}

/** Reads the stored workout once. A failed read is tried again by the next caller. */
export function loadDraft(): Promise<void> {
  reading ??= setting(DRAFT_KEY).then(
    (json) => {
      if (draft === undefined) set(parseDraft(json))
    },
    () => {
      reading = null
    },
  )
  return reading
}

// Erase Everything and a restore replace the settings table under this store: read it again.
onLogChanged((change) => {
  if (change !== 'reset' && change !== 'restore') return
  reading = null
  set(undefined)
  void loadDraft()
})

export const getDraft = (): WorkoutDraft | null | undefined => draft

function subscribe(cb: () => void): () => void {
  listeners.add(cb)
  return () => {
    listeners.delete(cb)
  }
}

/** The workout in progress: undefined until it has been read, null when there is none. */
export function useWorkoutDraft(): WorkoutDraft | null | undefined {
  useEffect(() => void loadDraft(), [])
  return useSyncExternalStore(subscribe, getDraft)
}

export function startDraft(next: WorkoutDraft): void {
  store(next)
}

/** One change to the workout in progress. Nothing happens when there is none. */
export function editDraft(change: (d: WorkoutDraft) => WorkoutDraft): void {
  if (draft) store(change(draft))
}

export function discardDraft(): void {
  store(null)
}
