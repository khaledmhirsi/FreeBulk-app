import type { DbAdapter } from '@nutai/db-adapter'

/**
 * Typed view over the `settings` rows onboarding writes.
 *
 * persist.ts promises "every setting below has a consumer". This file is that
 * consumer: one reader, one vocabulary, defaults that match what onboarding
 * would have written. ZERO React Native imports so it runs under Node in tests.
 */

export type TodayEmphasis = 'calories' | 'protein' | 'streak' | 'neutral'
export type Units = 'metric' | 'imperial'

export interface Preferences {
  units: Units
  rollover: boolean
  rolloverCapKcal: number
  /** Add today's burned calories (manual workouts + Health active energy) to the budget. */
  addBurnedCalories: boolean
  remindersEnabled: boolean
  streakEnabled: boolean
  savedMealsPinned: boolean
  healthScoreVisible: boolean
  todayEmphasis: TodayEmphasis
  /** The user said yes to Apple Health / Health Connect during onboarding or in Profile. */
  healthSync: boolean
  /** Working with a dietitian/coach: no app-originated nudges. */
  suppressNudges: boolean
  /** Save each camera meal photo to the phone's gallery. Add-only; never blocks a scan. */
  autoSavePhotos: boolean
  /** Local date (YYYY-MM-DD) the protein celebration last fired; '' if never. */
  celebratedOn: string
}

export const PREF_KEYS = {
  units: 'units',
  rollover: 'calories.rollover',
  rolloverCapKcal: 'calories.rolloverCapKcal',
  addBurnedCalories: 'calories.addBurned',
  remindersEnabled: 'reminders.enabled',
  streakEnabled: 'streak.enabled',
  savedMealsPinned: 'foods.savedPinned',
  healthScoreVisible: 'healthScore.visible',
  todayEmphasis: 'today.emphasis',
  healthSync: 'health.intent',
  suppressNudges: 'coaching.suppressNudges',
  autoSavePhotos: 'photos.autoSave',
  celebratedOn: 'celebration.lastDate',
} as const satisfies Record<keyof Preferences, string>

export const DEFAULT_PREFERENCES: Preferences = {
  // user_profile.units defaults to metric in the schema; agree with it.
  units: 'metric',
  rollover: false,
  rolloverCapKcal: 200,
  // Off by default: exercise estimates (MET tables, wrist sensors) run high, and
  // eating them back is the most common way a deficit silently disappears.
  addBurnedCalories: false,
  remindersEnabled: false,
  streakEnabled: true,
  savedMealsPinned: false,
  healthScoreVisible: false,
  todayEmphasis: 'calories',
  healthSync: false,
  suppressNudges: false,
  autoSavePhotos: false,
  celebratedOn: '',
}

const bool = (v: string | undefined, fallback: boolean) => (v == null || v === '' ? fallback : v === 'true')

export async function loadPreferencesCore(h: DbAdapter): Promise<Preferences> {
  const rows = await h.all<{ key: string; value: string }>('SELECT key, value FROM settings')
  const s = new Map(rows.map((r) => [r.key, r.value]))
  const d = DEFAULT_PREFERENCES

  // Older installs stored units only on user_profile (and log-weight read a
  // settings key nobody wrote, so metric users saw pounds). Profile is the fallback.
  let units = s.get(PREF_KEYS.units)
  if (units !== 'metric' && units !== 'imperial') {
    const p = await h.get<{ units: string }>('SELECT units FROM user_profile WHERE id = 1')
    units = p?.units === 'imperial' ? 'imperial' : d.units
  }

  const cap = Number(s.get(PREF_KEYS.rolloverCapKcal))
  const emphasis = s.get(PREF_KEYS.todayEmphasis)

  return {
    units: units as Units,
    rollover: bool(s.get(PREF_KEYS.rollover), d.rollover),
    rolloverCapKcal: Number.isFinite(cap) && cap >= 0 ? cap : d.rolloverCapKcal,
    addBurnedCalories: bool(s.get(PREF_KEYS.addBurnedCalories), d.addBurnedCalories),
    remindersEnabled: bool(s.get(PREF_KEYS.remindersEnabled), d.remindersEnabled),
    streakEnabled: bool(s.get(PREF_KEYS.streakEnabled), d.streakEnabled),
    savedMealsPinned: bool(s.get(PREF_KEYS.savedMealsPinned), d.savedMealsPinned),
    healthScoreVisible: bool(s.get(PREF_KEYS.healthScoreVisible), d.healthScoreVisible),
    todayEmphasis:
      emphasis === 'calories' || emphasis === 'protein' || emphasis === 'streak' || emphasis === 'neutral'
        ? emphasis
        : d.todayEmphasis,
    healthSync: bool(s.get(PREF_KEYS.healthSync), d.healthSync),
    suppressNudges: bool(s.get(PREF_KEYS.suppressNudges), d.suppressNudges),
    autoSavePhotos: bool(s.get(PREF_KEYS.autoSavePhotos), d.autoSavePhotos),
    celebratedOn: s.get(PREF_KEYS.celebratedOn) ?? d.celebratedOn,
  }
}

export async function setPreferenceCore<K extends keyof Preferences>(
  h: DbAdapter,
  key: K,
  value: Preferences[K],
): Promise<void> {
  await h.run('INSERT OR REPLACE INTO settings (key, value) VALUES (?,?)', [PREF_KEYS[key], String(value)])
  if (key === 'units') {
    // Keep the profile column in step so the two stores can never disagree again.
    await h.run('UPDATE user_profile SET units = ? WHERE id = 1', [String(value)])
  }
}
