import type { DbAdapter } from '@nutai/db-adapter'
import { addDays } from '../data/today-core'
import { localDate } from '../data/date-utils'

/**
 * What gets written to Health (Apple Health or Health Connect), decided without touching either.
 * ZERO React Native imports — tested under Node.
 */

export interface HealthMeal {
  id: string
  loggedAt: number
  kcal: number
  /** Null when no item reported it (a quick add with the macro left blank): not written, never written as 0 g. */
  proteinG: number | null
  carbsG: number | null
  fatG: number | null
  name: string
  /** Changes whenever the numbers change; equal fingerprints mean "already written". */
  fingerprint: string
}

/**
 * A meal's HealthKit sync identifier. The ONE spelling: `writeMeal` saves under
 * it and the delete in sync.ts matches on it. Changing it orphans every sample
 * already in the user's Health store.
 */
export const mealSyncIdentifier = (id: string) => `freebulk:meal:${id}`

/** A weigh-in's sync identifier: one per local day, so re-logging today replaces it. Same rule as above. */
export const weightSyncIdentifier = (localDate: string) => `freebulk:weight:${localDate}`

/**
 * HKSyncVersion for a write. HealthKit replaces a sample only on a STRICTLY
 * greater version, so two rewrites must never share one: milliseconds, bumped
 * past the last version handed out (whole seconds left a same-second edit stale
 * for good, because its fingerprint was recorded as written).
 */
export function nextSyncVersion(nowMs: number, last: number): number {
  return Math.max(nowMs, last + 1)
}

/** How far back a sync looks for meals that never reached Health. */
export const HEALTH_RETRY_DAYS = 7

/**
 * The meals Health should hold: everything logged on `date` and the
 * `HEALTH_RETRY_DAYS` days before it, plus every meal already written to Health
 * (`alsoIds`) that still exists. The window is what retries a meal whose first
 * write failed or that was logged just before midnight; the ids are what lets an
 * edit to any older day reach Health.
 */
export async function mealsForHealthCore(h: DbAdapter, date: string, alsoIds: readonly string[] = []): Promise<HealthMeal[]> {
  // Meal ids are integers we wrote ourselves; anything else is dropped before it reaches the SQL.
  const ids = alsoIds.map(Number).filter(Number.isInteger)
  const rows = await h.all<{
    id: number
    logged_at: number
    kcal: number | null
    p: number | null
    c: number | null
    f: number | null
    names: string | null
  }>(
    `SELECT m.id, m.logged_at,
       SUM(li.snap_energy_kcal * li.grams / 100.0 * m.portion_eaten_fraction) AS kcal,
       SUM(li.snap_protein_g   * li.grams / 100.0 * m.portion_eaten_fraction) AS p,
       SUM(li.snap_carb_g      * li.grams / 100.0 * m.portion_eaten_fraction) AS c,
       SUM(li.snap_fat_g       * li.grams / 100.0 * m.portion_eaten_fraction) AS f,
       GROUP_CONCAT(li.display_name, char(31)) AS names
     FROM meals m
     JOIN log_items li ON li.meal_id = m.id
     WHERE (m.local_date BETWEEN ? AND ?${ids.length ? ` OR m.id IN (${ids.join(',')})` : ''})
       AND m.analysis_status IN ('complete','manual')
     GROUP BY m.id
     ORDER BY m.logged_at ASC`,
    [addDays(date, -HEALTH_RETRY_DAYS), date],
  )

  const r1 = (v: number | null) => Math.round((v ?? 0) * 10) / 10
  // SUM is NULL only when every item's value is NULL: unknown, not zero.
  const known = (v: number | null) => (v == null ? null : r1(v))
  return rows.map((r) => {
    const meal = {
      id: String(r.id),
      loggedAt: r.logged_at,
      kcal: r1(r.kcal),
      proteinG: known(r.p),
      carbsG: known(r.c),
      fatG: known(r.f),
      name: shortName(r.names),
    }
    return { ...meal, fingerprint: `${meal.kcal}|${meal.proteinG}|${meal.carbsG}|${meal.fatG}|${meal.loggedAt}` }
  })
}

/** Names are joined with U+001F, never a comma: "Rice, white" is one item. */
function shortName(names: string | null): string {
  const parts = (names ?? '').split('\u001f').filter(Boolean)
  if (parts.length === 0) return 'Meal'
  return parts.length <= 3 ? parts.join(', ') : `${parts.slice(0, 3).join(', ')} +${parts.length - 3}`
}

/** Meals whose fingerprint differs from what was last written. */
export function mealsToWrite(meals: HealthMeal[], written: Record<string, string>): HealthMeal[] {
  return meals.filter((m) => written[m.id] !== m.fingerprint)
}

/**
 * What a written meal's entry becomes once its Health sample is deleted. The
 * id stays in the map so that an Undo (which restores the same id, on any day)
 * is still looked up and written again.
 */
export const REMOVED = 'removed'

/** The meals whose sample Health still holds, as far as the ledger remembers (an erase does not rely on it). */
export function writtenSampleIds(written: Record<string, string>): string[] {
  return Object.keys(written).filter((id) => written[id] !== REMOVED)
}

/**
 * The whole decision, given `meals` from `mealsForHealthCore(h, date, Object.keys(written))`:
 *   write  — new or changed meals (including an edited meal on a past day, and a restored one);
 *   remove — meals Health still has a sample for that no longer exist in the log.
 */
export function planHealthSync(meals: HealthMeal[], written: Record<string, string>): { write: HealthMeal[]; remove: string[] } {
  const present = new Set(meals.map((m) => m.id))
  return {
    write: mealsToWrite(meals, written),
    remove: writtenSampleIds(written).filter((id) => !present.has(id)),
  }
}

const WRITTEN_KEY = 'health.writtenMeals'

export async function loadWrittenCore(h: DbAdapter): Promise<Record<string, string>> {
  const row = await h.get<{ value: string }>('SELECT value FROM settings WHERE key = ?', [WRITTEN_KEY])
  try {
    const parsed = row ? (JSON.parse(row.value) as unknown) : {}
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, string>) : {}
  } catch {
    return {}
  }
}

/** Remember what was written. Keeps the newest 500 meal ids so the row never grows without bound. */
export async function saveWrittenCore(h: DbAdapter, written: Record<string, string>): Promise<void> {
  const ids = Object.keys(written).sort((a, b) => Number(b) - Number(a)).slice(0, 500)
  const trimmed = Object.fromEntries(ids.map((id) => [id, written[id]!]))
  await h.run('INSERT OR REPLACE INTO settings (key, value) VALUES (?,?)', [WRITTEN_KEY, JSON.stringify(trimmed)])
}

/**
 * A HealthKit workout activity key in plain words: "running" -> "Running".
 * Apple's "traditional" strength training is what people call strength training.
 */
export function workoutLabel(key: string | undefined): string {
  if (!key || key === 'other') return 'Workout'
  if (key === 'traditionalStrengthTraining') return 'Strength Training'
  return key.replace(/([A-Z])/g, ' $1').replace(/^./, (c) => c.toUpperCase())
}

/**
 * The Health weigh-in worth offering on Log Weight: one from today, when the app
 * has no entry for today yet. Older samples are not offered, because the entry
 * is dated today and a past weight saved as today's would be fiction.
 * `lastEntryDay` is `WeightPoint.day` (days since epoch of the entry's local date).
 */
export function healthWeightOffer(
  sample: { kg: number; at: number } | null,
  lastEntryDay: number | null,
  today: string,
): number | null {
  if (!sample || !(sample.kg > 0) || localDate(sample.at) !== today) return null
  const todayNo = Math.floor(Date.parse(`${today}T00:00:00Z`) / 86_400_000)
  return lastEntryDay != null && lastEntryDay >= todayNo ? null : sample.kg
}
