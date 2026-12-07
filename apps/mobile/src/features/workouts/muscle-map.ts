import { useEffect, useSyncExternalStore } from 'react'
import { onLogChanged } from '../../data/events'
import { db, putSetting, setting } from '../../data/repo'
import { liftingSessionsCore, MUSCLE_SETTINGS_KEY, muscleHistoryCore, parseMuscleSettings, type MuscleHistory, type MuscleSettings } from './muscle-map-core'

/** The data side of the muscle map: the 30-day read and the stored custom and hidden muscles. */

export const muscleHistory = async (today: string): Promise<MuscleHistory> => muscleHistoryCore(await db(), today)

export const liftingSessions = async () => liftingSessionsCore(await db())

/** What the hook returns until the stored settings are read: callers compare by reference before writing. */
export const NO_MUSCLE_SETTINGS: MuscleSettings = { custom: {}, hidden: [] }

/** Undefined until the stored settings have been read. */
let current: MuscleSettings | undefined
let reading: Promise<void> | null = null
let writing: Promise<void> = Promise.resolve()
const listeners = new Set<() => void>()

function set(next: MuscleSettings | undefined): void {
  current = next
  for (const l of listeners) l()
}

function loadSettings(): Promise<void> {
  reading ??= setting(MUSCLE_SETTINGS_KEY).then(
    (json) => {
      if (current === undefined) set(parseMuscleSettings(json))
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
  void loadSettings()
})

function subscribe(cb: () => void): () => void {
  listeners.add(cb)
  return () => {
    listeners.delete(cb)
  }
}

/** The stored settings; nothing custom and nothing hidden until they have been read. */
export function useMuscleSettings(): MuscleSettings {
  useEffect(() => void loadSettings(), [])
  return useSyncExternalStore(subscribe, () => current) ?? NO_MUSCLE_SETTINGS
}

/** The stored settings, read now if they were not yet; undefined when the read fails. */
export async function readMuscleSettings(): Promise<MuscleSettings | undefined> {
  await loadSettings()
  return current
}

/** Resolves once this write is stored (or has failed: it never rejects). */
export function saveMuscleSettings(next: MuscleSettings): Promise<void> {
  set(next)
  const json = JSON.stringify({ v: 1, custom: next.custom, hidden: next.hidden })
  // A failed write keeps the change on screen; the next save writes the whole of it again.
  writing = writing.then(() => putSetting(MUSCLE_SETTINGS_KEY, json)).catch(() => undefined)
  return writing
}
