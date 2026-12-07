import type { DbAdapter } from '@nutai/db-adapter'
import { safeFloor, type Sex } from '@nutai/goals'
import { BACKUP_EXPORTED_KEY } from '../../data/backup-core'
import { PREF_KEYS } from '../../data/preferences-core'
import { addDays, endOfLocalDay } from '../../data/today-core'
import { TRAINING_KEYS, parseWeekdays, trainingDayTargets, weekdayOf } from '../training/training-core'
import { shiftText, weekdaysList } from './rows-core'

export type NeedId = 'backup' | 'days' | 'reminders' | 'health' | 'scanPhotos'

export interface NeedItem {
  id: NeedId
  /** What Not Now remembers: 'backup', or 'days:1,3,5' so a different pattern can come back. */
  key: string
  title: string
  detail: string
  action: string
  days?: number[]
}

/** A JSON array of keys in `settings`, so it travels in backups. */
export const NOT_NOW_KEY = 'profile.notNow'

const BLOCKS = 3
const DAYS_PER_BLOCK = 7

/**
 * Weekdays (0 = Sunday) with a workout in at least 2 of the last 3 full 7-day blocks ending
 * yesterday. Null with under 3 weeks of history, no such weekday, or all 7 (nothing to say).
 */
export function weekdayPattern(workoutDates: readonly string[], today: string): number[] | null {
  const seen = new Set(workoutDates)
  const blocksWith = new Array<number>(7).fill(0)
  for (let b = 0; b < BLOCKS; b++) {
    const inBlock = new Set<number>()
    for (let d = 0; d < DAYS_PER_BLOCK; d++) {
      const date = addDays(today, -1 - b * DAYS_PER_BLOCK - d)
      if (seen.has(date)) inBlock.add(weekdayOf(date))
    }
    for (const w of inBlock) blocksWith[w]!++
  }
  // The oldest block must have a workout, or there are not 3 weeks of history yet.
  const oldest = Array.from({ length: DAYS_PER_BLOCK }, (_, d) => addDays(today, -1 - (BLOCKS - 1) * DAYS_PER_BLOCK - d))
  if (!oldest.some((d) => seen.has(d))) return null
  const days = blocksWith.flatMap((n, w) => (n >= 2 ? [w] : []))
  return days.length === 0 || days.length === 7 ? null : days
}

async function notNowKeys(h: DbAdapter): Promise<string[]> {
  const row = await h.get<{ value: string }>('SELECT value FROM settings WHERE key = ?', [NOT_NOW_KEY])
  try {
    const v: unknown = JSON.parse(row?.value ?? '[]')
    return Array.isArray(v) ? v.filter((k): k is string => typeof k === 'string') : []
  } catch {
    return []
  }
}

export async function notNowCore(h: DbAdapter, key: string): Promise<void> {
  const keys = await notNowKeys(h)
  if (keys.includes(key)) return
  await h.run('INSERT OR REPLACE INTO settings (key, value) VALUES (?,?)', [NOT_NOW_KEY, JSON.stringify([...keys, key])])
}

async function daysDetail(h: DbAdapter, today: string, days: number[], eatMore: boolean): Promise<string> {
  const plain = 'Used for your day type on Home and Workouts'
  if (!eatMore) return plain
  const [goal, profile] = await Promise.all([
    h.get<{ target_kcal: number; bmr: number }>(
      'SELECT target_kcal, bmr FROM goals WHERE effective_from <= ? ORDER BY effective_from DESC, id DESC LIMIT 1',
      [endOfLocalDay(today)],
    ),
    h.get<{ sex: string | null }>('SELECT sex FROM user_profile WHERE id = 1'),
  ])
  if (!goal) return plain
  const sex: Sex = profile?.sex === 'male' || profile?.sex === 'female' ? profile.sex : 'unspecified'
  const t = trainingDayTargets({ baseKcal: goal.target_kcal, trainingDaysPerWeek: days.length, floorKcal: safeFloor(sex, goal.bmr) })
  return shiftText(Math.round(goal.target_kcal), Math.round(t.trainingKcal), Math.round(t.restKcal))
}

export interface NeedsEnv {
  healthAvailable: boolean
  healthName: string
  canSavePhotos: boolean
  /** False on a build with no notifications (reminderPermission 'unavailable'): no reminder can appear. */
  canRemind: boolean
}

const REMINDER_DAYS = 3
const SETTING_KEYS = [
  BACKUP_EXPORTED_KEY,
  TRAINING_KEYS.weekdays,
  TRAINING_KEYS.eatMore,
  PREF_KEYS.remindersEnabled,
  PREF_KEYS.suppressNudges,
  PREF_KEYS.healthSync,
  PREF_KEYS.autoSavePhotos,
]

/**
 * What the Profile tab asks of the user, in order: back up, confirm training days, then the asks
 * that wait for a reason (reminders, Health, scan photos).
 */
export async function needsCore(h: DbAdapter, today: string, env: NeedsEnv): Promise<NeedItem[]> {
  const [settings, dates, first, hidden, loggedDays, weighIns, manualWorkouts, photoMeal] = await Promise.all([
    h.all<{ key: string; value: string }>(`SELECT key, value FROM settings WHERE key IN (${SETTING_KEYS.map(() => '?').join(',')})`, SETTING_KEYS),
    h.all<{ local_date: string }>('SELECT DISTINCT local_date FROM exercise_entries WHERE local_date >= ?', [addDays(today, -21)]),
    h.get<{ m: string | null }>('SELECT MIN(local_date) m FROM exercise_entries'),
    notNowKeys(h),
    h.get<{ n: number }>('SELECT COUNT(DISTINCT local_date) n FROM meals'),
    h.get<{ n: number }>('SELECT COUNT(*) n FROM weight_entries'),
    h.get<{ n: number }>(`SELECT COUNT(*) n FROM exercise_entries WHERE provenance = 'manual'`),
    h.get<{ n: number }>('SELECT EXISTS(SELECT 1 FROM meals WHERE photo_uri IS NOT NULL) n'),
  ])
  const s = new Map(settings.map((r) => [r.key, r.value]))
  const items: NeedItem[] = []

  if (!s.has(BACKUP_EXPORTED_KEY)) {
    items.push({ id: 'backup', key: 'backup', title: 'No backup yet', detail: 'Your log lives only on this phone.', action: 'Back Up' })
  }

  if (parseWeekdays(s.get(TRAINING_KEYS.weekdays)).length === 0 && first?.m != null && first.m <= addDays(today, -21)) {
    const days = weekdayPattern(
      dates.map((r) => r.local_date),
      today,
    )
    if (days) {
      items.push({
        id: 'days',
        key: `days:${days.join(',')}`,
        title: `Your workouts look like ${weekdaysList(days)}`,
        detail: await daysDetail(h, today, days, s.get(TRAINING_KEYS.eatMore) === '1'),
        action: 'Use These',
        days,
      })
    }
  }

  const on = (key: string) => s.get(key) === 'true'
  const logged = loggedDays?.n ?? 0
  if (env.canRemind && logged >= REMINDER_DAYS && !on(PREF_KEYS.remindersEnabled) && !on(PREF_KEYS.suppressNudges)) {
    items.push({
      id: 'reminders',
      key: 'reminders',
      title: 'Want a nudge to log?',
      detail: `You have logged on ${logged} days. At most 2 a day, learned from when you log.`,
      action: 'Turn On',
    })
  }

  // The onboarding weigh-in is the first row; a second one, or a manual workout, is real use.
  if (env.healthAvailable && !on(PREF_KEYS.healthSync) && ((weighIns?.n ?? 0) >= 2 || (manualWorkouts?.n ?? 0) >= 1)) {
    items.push({ id: 'health', key: 'health', title: `Sync with ${env.healthName}?`, detail: 'Weight and workouts, kept in step.', action: 'Turn On' })
  }

  if (env.canSavePhotos && !on(PREF_KEYS.autoSavePhotos) && photoMeal?.n === 1) {
    items.push({
      id: 'scanPhotos',
      key: 'scanPhotos',
      title: 'Keep scan photos?',
      detail: 'Copies photos you take in the scanner to your photo library.',
      action: 'Turn On',
    })
  }
  return items.filter((i) => !hidden.includes(i.key))
}

export function visibleNeeds(items: readonly NeedItem[], expanded: boolean): { shown: NeedItem[]; more: number } {
  const shown = expanded ? [...items] : items.slice(0, 2)
  return { shown, more: items.length - shown.length }
}
