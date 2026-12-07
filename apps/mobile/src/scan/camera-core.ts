import type { Href } from 'expo-router'
import type { PhotoSource } from '../photos/photo-rules'
import type { Area } from '../theme/area'
import { ADD_ACTIONS } from '../ui/addActions'
import type { SymbolName } from '../ui/Icon'
import { MAX_SCAN_PHOTOS } from './capture-core'

export const CAMERA_HINT = 'Fit the plate, the pack or its nutrition table in frame'
export const LABEL_HINT = 'Fit the nutrition table in frame'

export interface Shot {
  uri: string
  source: PhotoSource
}

/** Appends in order and never grows past max. */
export function addShots(shots: readonly Shot[], more: readonly Shot[], max = MAX_SCAN_PHOTOS): Shot[] {
  return [...shots, ...more].slice(0, max)
}

export function slotsLeft(shots: readonly Shot[], max = MAX_SCAN_PHOTOS): number {
  return Math.max(0, max - shots.length)
}

/** A way to log; `href` is null for water, which adds a glass in place. */
type Way = { key: string; label: string; icon: SymbolName; area: Area; href: Href | null }
type ScreenWay = Omit<Way, 'href'> & { href: Href }

const action = (key: string): Way => {
  const a = ADD_ACTIONS.find((x) => x.key === key)
  if (!a) throw new Error(`No add action: ${key}`)
  return a
}

const screen = (key: string): ScreenWay => {
  const a = action(key)
  if (!a.href) throw new Error(`No add action with a screen: ${key}`)
  return { ...a, href: a.href }
}

/** The other ways to log, shown in one row on the camera: search, fast, describe, quick. */
export const CAMERA_WAYS: ReadonlyArray<ScreenWay> = [
  { ...screen('search'), label: 'Search' },
  { ...screen('fast'), label: 'Meals' },
  { ...screen('describe'), label: 'Describe' },
  { ...screen('quick'), label: 'Quick Add' },
]

/** Behind "More": exercise, weight, sleep, and water (a glass added in place, no screen). */
export const CAMERA_MORE: ReadonlyArray<Way> = [action('exercise'), action('weight'), action('sleep'), action('water')]
