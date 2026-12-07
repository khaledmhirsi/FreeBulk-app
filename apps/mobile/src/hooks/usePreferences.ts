import { useCallback, useEffect, useState } from 'react'
import { onLogChanged } from '../data/events'
import { loadPreferences, setPreference, type Preferences } from '../data/repo'

export type { Preferences }

/** Settings as typed values. `set` persists and notifies every other listener. */
export function usePreferences(): {
  prefs: Preferences | null
  set: <K extends keyof Preferences>(key: K, value: Preferences[K]) => Promise<void>
} {
  const [prefs, setPrefs] = useState<Preferences | null>(null)

  useEffect(() => {
    let alive = true
    const load = () =>
      void loadPreferences().then((p) => {
        if (alive) setPrefs(p)
      })
    load()
    const off = onLogChanged((c) => {
      if (c === 'preference' || c === 'restore' || c === 'reset') load()
    })
    return () => {
      alive = false
      off()
    }
  }, [])

  const set = useCallback(async <K extends keyof Preferences>(key: K, value: Preferences[K]) => {
    setPrefs((p) => (p ? { ...p, [key]: value } : p))
    await setPreference(key, value)
  }, [])

  return { prefs, set }
}
