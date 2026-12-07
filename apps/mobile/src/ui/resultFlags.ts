import { useSyncExternalStore } from 'react'

/**
 * UI-only memory for the review screen: which scan the user already saved as a
 * meal template (the Save sheet is a separate route, so the review screen
 * cannot hold this in local state). Nothing here touches stored data.
 */
let savedKey: string | null = null
const listeners = new Set<() => void>()

function subscribe(l: () => void) {
  listeners.add(l)
  return () => {
    listeners.delete(l)
  }
}

export function markTemplateSaved(key: string) {
  savedKey = key
  for (const l of listeners) l()
}

export function useTemplateSaved(key: string | null): boolean {
  return useSyncExternalStore(subscribe, () => key != null && savedKey === key, () => false)
}
