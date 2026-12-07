import { useSyncExternalStore } from 'react'

const TABS = new Set(['food', 'workouts', 'progress', 'profile'])

/** The tab a path belongs to ("/" is Home); null for a screen pushed on top of the tabs (/camera, /meal). */
export function tabOf(pathname: string): string | null {
  if (pathname === '/') return 'home'
  const first = pathname.split('/')[1] ?? ''
  return TABS.has(first) ? first : null
}

/** The last tab on screen: a screen pushed on top of the tabs does not change it. Fed by the tabs layout. */
let last: string | null = null
const listeners = new Set<() => void>()

export function setLastTab(pathname: string): void {
  const tab = tabOf(pathname)
  if (tab === null || tab === last) return
  last = tab
  for (const l of listeners) l()
}

function subscribe(cb: () => void): () => void {
  listeners.add(cb)
  return () => {
    listeners.delete(cb)
  }
}

export const useLastTab = (): string | null => useSyncExternalStore(subscribe, () => last)
