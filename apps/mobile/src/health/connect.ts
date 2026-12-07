import { setPreference } from '../data/repo'
import { requestPermissions, type AuthResult } from './store'
import { syncDayToHealth } from './sync'

/**
 * The one call the Profile Health switch makes (Apple Health or Health Connect).
 *
 * Presents the permission sheet, records the user's intent so sync and the
 * Health readout switch on, and writes today's meals immediately so the user
 * sees them land in Health. `prompted` is not "granted" — see healthkit.ts.
 * Android reports grants: when it says nothing was allowed, sync stays off.
 */
export async function connectHealth(): Promise<AuthResult> {
  const res = await requestPermissions()
  if (res.prompted && res.granted !== 0) {
    await setPreference('healthSync', true)
    await syncDayToHealth().catch(() => 0)
  }
  return res
}

/** Stop syncing and stop reading. Data already in Health stays there — Health owns it now. */
export async function disconnectHealth(): Promise<void> {
  await setPreference('healthSync', false)
}
