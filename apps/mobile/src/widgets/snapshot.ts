import { db, localDate } from '../data/repo'
import { loadToday } from '../data/today'
import { latestWeightKgCore, loggedSlotsCore, usualSlotsCore } from '../features/coach/options-core'
import { buildTimeline, type TimelineEntry } from './snapshot-core'

export { onLogChanged } from '../data/events'
export type { MacroProgress, TimelineEntry, TodaySnapshot, WidgetBlock } from './snapshot-core'

/**
 * Everything a home-screen / lock-screen widget may show, computed by the same
 * functions the Home tab and the coach use so they can never disagree: the
 * numbers come from `loadToday` (training-adjusted target included), the words
 * from snapshot-core.ts.
 *
 * Plain JSON-serialisable on purpose: widget runtimes (WidgetKit, Glance) get a
 * copy, not a live connection to SQLite.
 */
export async function getTodayTimeline(now = Date.now()): Promise<TimelineEntry[]> {
  const h = await db()
  const date = localDate(now)
  const [today, usualSlots, loggedSlotsToday, bodyWeightKg] = await Promise.all([
    loadToday(date, now),
    usualSlotsCore(h, date),
    loggedSlotsCore(h, date),
    latestWeightKgCore(h),
  ])
  return buildTimeline({ ...today, usualSlots, loggedSlotsToday, bodyWeightKg }, now)
}
