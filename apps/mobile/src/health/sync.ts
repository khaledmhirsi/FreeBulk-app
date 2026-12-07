import { Platform } from 'react-native'
import { onLogChanged } from '../data/events'
import { db, loadPreferences, localDate } from '../data/repo'
import { deleteAllWritten, deleteMeal, HEALTH_PLATFORM, writeMeal, writeWeight } from './store'
import { HealthLeftoversError } from '../data/erase-core'
import {
  loadWrittenCore,
  mealsForHealthCore,
  nextSyncVersion,
  planHealthSync,
  REMOVED,
  saveWrittenCore,
} from './sync-core'

/**
 * Keeps Health in step with the log (Apple Health on iOS, Health Connect on
 * Android): every meal as one Food correlation / Nutrition record, every
 * weigh-in as a Body Mass / Weight sample. An edited meal is rewritten whichever
 * day it is on, a deleted meal's sample is removed (see `planHealthSync`), and
 * each run also picks up the last week's meals that never got written.
 *
 * Runs only when the user said yes to Health (`health.intent`). A failed write is
 * not retried in a loop — the next log change re-attempts everything not yet
 * written, which covers "permission granted later" without a background job.
 */

let running: Promise<void> | null = null
let again = false
let lastVersion = 0

export async function syncDayToHealth(date = localDate(Date.now())): Promise<number> {
  if (!HEALTH_PLATFORM) return 0
  const prefs = await loadPreferences()
  if (!prefs.healthSync) return 0

  const h = await db()
  const written = await loadWrittenCore(h)
  const plan = planHealthSync(await mealsForHealthCore(h, date, Object.keys(written)), written)
  let count = 0
  for (const id of plan.remove) {
    // Failed (no permission, no HealthKit): keep the entry and try again on the next change.
    if (!(await deleteMeal(id))) continue
    written[id] = REMOVED
    count++
  }
  let refused = 0
  for (const m of plan.write) {
    // Strictly increasing on every rewrite, which is what makes HealthKit
    // replace the old sample instead of ignoring the new one.
    lastVersion = nextSyncVersion(Date.now(), lastVersion)
    const ok = await writeMeal({ ...m, version: lastVersion })
    if (!ok) {
      // One meal Health refuses must not hold back every meal after it (they are tried oldest
      // first, on every run). Three refusals is no permission or no HealthKit: stop, and try
      // again on the next change.
      if (++refused >= 3) break
      continue
    }
    written[m.id] = m.fingerprint
    count++
  }
  if (count) await saveWrittenCore(h, written)
  return count
}

/** How many times an erase asks Health to delete before it gives up; each call removes all it can. */
const ERASE_ROUNDS = 20

/**
 * Erase: take everything this app wrote back out of Health, meals and weigh-ins. By owner, not
 * from the written-meals ledger, which remembers only the newest 500 meals: Health is asked
 * until a call finds nothing left, and anything short of that is reported as a leftover.
 * Runs whatever the sync preference says: an erase removes what was written. Must run BEFORE the
 * settings table is wiped (`resetEverything`), which is what says whether Health was ever used.
 */
export async function removeAllWrittenSamples(): Promise<void> {
  if (!HEALTH_PLATFORM) return
  // Never connected (sync off, nothing ever written): Health refuses the delete, and that is not a leftover.
  const everUsed = (await loadPreferences()).healthSync || Object.keys(await loadWrittenCore(await db())).length > 0
  for (let round = 0; round < ERASE_ROUNDS; round++) {
    const removed = await deleteAllWritten()
    if (removed === 0) return
    if (removed == null) break
  }
  // The erase goes on, and the user is told that something stayed in Health.
  if (everUsed) throw new HealthLeftoversError(Platform.OS === 'android' ? 'android' : 'ios')
}

async function syncLatestWeight(): Promise<void> {
  if (!HEALTH_PLATFORM) return
  const prefs = await loadPreferences()
  if (!prefs.healthSync) return
  const h = await db()
  const row = await h.get<{ local_date: string; weight_kg: number; logged_at: number }>(
    'SELECT local_date, weight_kg, logged_at FROM weight_entries ORDER BY local_date DESC LIMIT 1',
  )
  if (!row) return
  // No await between the read and the version: a later read always carries a higher one. `logged_at`
  // cannot be the version, because an Undo puts the earlier weight back with its earlier time.
  lastVersion = nextSyncVersion(Date.now(), lastVersion)
  await writeWeight({ localDate: row.local_date, kg: row.weight_kg, loggedAt: row.logged_at, version: lastVersion })
}

/** Serialises syncs: a burst of log events produces one trailing sync, never parallel writers. */
function scheduleMealSync(): void {
  if (running) {
    again = true
    return
  }
  running = syncDayToHealth()
    .then(() => undefined)
    .catch(() => undefined)
    .finally(() => {
      running = null
      if (again) {
        again = false
        scheduleMealSync()
      }
    })
}

/** Subscribe once at app start. Returns the unsubscribe. */
export function startHealthSync(): () => void {
  scheduleMealSync()
  return onLogChanged((change) => {
    if (change === 'meal' || change === 'restore' || change === 'preference') scheduleMealSync()
    if (change === 'weight') void syncLatestWeight().catch(() => undefined)
  })
}
