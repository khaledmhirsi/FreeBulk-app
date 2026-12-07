import { addDays } from '../../data/today-core'
import { weekdayIndex, weekStart } from '../game/progress-core'
import { REGION_NAMES, type Region } from './muscles'
import type { Rested } from './muscle-map-core'
import type { WorkoutDraft } from './workout-core'

export type MapMode = 'last' | 'week'

const days = (n: number) => `${n} ${n === 1 ? 'day' : 'days'}`

export interface MapCardInput {
  draft: WorkoutDraft | null
  rested: readonly Rested[]
  hasHistory: boolean
  mode: MapMode
  isolated: Region | null
}

/** What the Muscle Map card's Start button says and which muscles blink. Pure: the card only draws it. */
export function mapCardState({ draft, rested, hasHistory, mode, isolated }: MapCardInput) {
  const n = draft?.exercises.length ?? 0
  if (draft && n > 0) {
    const startTitle = `Resume Workout · ${n} ${n === 1 ? 'exercise' : 'exercises'}`
    return { startTitle, startLabel: startTitle.replace(' · ', ', '), showPickOwn: false, blink: [] as Region[], emptyLine: null, showRepeatLast: false }
  }
  const showRepeatLast = hasHistory
  if (rested.length === 0) {
    return { startTitle: 'Start Workout', startLabel: 'Start Workout', showPickOwn: false, blink: [] as Region[], emptyLine: hasHistory ? null : 'Your trained muscles light up here.', showRepeatLast }
  }
  const named = rested.slice(0, 3).map((x) => `${REGION_NAMES[x.region]}, ${days(x.days)}`)
  const list = rested.length > 3 ? `${named.join(', ')} and ${rested.length - 3} more` : named.length > 1 ? `${named.slice(0, -1).join(', ')} and ${named[named.length - 1]}` : named[0]
  return {
    startTitle: 'Start',
    startLabel: `Start with ${list}, rested longest`,
    showPickOwn: true,
    blink: mode === 'week' || isolated ? ([] as Region[]) : rested.map((x) => x.region),
    emptyLine: null,
    showRepeatLast,
  }
}

/** The isolate and info sheets' height: at most 48% of the screen (spec). */
export const sheetHeight = (screenHeight: number) => Math.floor(screenHeight * 0.48)

/** The card's one sheet (iOS presents only one at a time): the info, else the isolated muscle's, else none. */
export const sheetShows = (isolated: Region | null, info: boolean): 'info' | 'muscle' | null =>
  info ? 'info' : isolated ? 'muscle' : null

/** How far to scroll down so a muscle's lowest point (screen y) sits at least 12 pt above the sheet's top. */
export const keepAboveSheet = (bottom: number, sheetTop: number) => Math.max(0, bottom - (sheetTop - 12))

/** Week replay: the day indexes it paints, Monday (0) to today, one per step. */
export const replayDays = (today: string) => Array.from({ length: weekdayIndex(today) + 1 }, (_, i) => i)

/** The strip's date for each index: seven days ending today, oldest first (see workoutLogCore). */
const stripDate = (today: string, i: number) => addDays(today, i - 6)

export function sessionsThisWeek(week: readonly number[], today: string): number {
  const start = weekStart(today)
  return week.reduce((sum, n, i) => (stripDate(today, i) >= start ? sum + n : sum), 0)
}

/** Past days in the strip with no workout; today is never one, and nobody with no workout yet has any. */
export function restDays(week: readonly number[], today: string, hasAny: boolean): Set<string> {
  const out = new Set<string>()
  if (!hasAny) return out
  week.forEach((n, i) => {
    if (n === 0 && stripDate(today, i) < today) out.add(stripDate(today, i))
  })
  return out
}

const BUTTON_EDGE = 4 // ChunkyButton draws a 4 pt edge under its fill
// The slot under Start, MIN_TAP_TARGET tall with no edge, reserved in every state: Pick my own in Last trained,
// the week replay (day marks and play) in Week.
const mapCard = (segmented: number, pickOwn: number) => 12 + segmented + 32 + 286 + 24 + 10 + (54 + BUTTON_EDGE) + 2 + pickOwn + 14

/**
 * The first screen, from the real code: TabTitleRow minHeight, layout.top, MIN_TAP_TARGET, and DayHeader:
 * the strip column (weekday line at the font's own height, about 13 pt SF / 15 dp Roboto, + 4 + 36 circle
 * + 4 + 10 mark slot, past its 56 minHeight) + 2 x 4 pad.
 */
export const FIRST_SCREEN = {
  ios: { height: 852, statusBar: 59, titleRow: 52, weekStrip: 75, top: 8, weekLine: 32, figures: 286, mapCard: mapCard(32, 44), tabBar: 88 },
  android: { height: 915, statusBar: 40, titleRow: 72, weekStrip: 77, top: 8, weekLine: 32, figures: 286, mapCard: mapCard(40, 48), tabBar: 104 },
} as const

/** What is left of the first screen once everything down to the slot under Start (Pick my own) is on it. */
export function firstScreenSpare(platform: 'ios' | 'android'): number {
  const f = FIRST_SCREEN[platform]
  return f.height - f.statusBar - f.titleRow - f.weekStrip - f.top - f.weekLine - f.mapCard - f.tabBar
}
