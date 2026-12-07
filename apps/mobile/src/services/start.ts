import { startHealthSync } from '../health/sync'
import { startReminders } from '../reminders/scheduler'
import { expireStaleDrafts, interruptPendingDrafts, sweepOrphanPhotos } from '../scan/capture'

/**
 * Long-lived subscriptions that must exist for the whole app session.
 * Call once from the root layout: `useEffect(() => startBackgroundServices(), [])`.
 */
export function startBackgroundServices(): () => void {
  void expireStaleDrafts()
  void interruptPendingDrafts()
  void sweepOrphanPhotos()
  const stops = [startHealthSync(), startReminders()]
  return () => {
    for (const stop of stops) stop()
  }
}
