import type { Href } from 'expo-router'
import type { Area } from '../theme/area'
import type { ControlIconName } from './Icon'

/**
 * Everything the "+" opens. Each entry is real logging — never a paywall, never
 * an upsell. Food first, then the day's other areas.
 */
export const ADD_ACTIONS: ReadonlyArray<{
  key: string
  label: string
  icon: ControlIconName
  area: Area
  /** Null: no screen, the menu does it in place (water adds one glass to today). */
  href: Href | null
}> = [
  { key: 'scan', label: 'Scan Food', icon: 'camera', area: 'food', href: '/camera' },
  { key: 'search', label: 'Search Foods', icon: 'search', area: 'food', href: '/food-search' },
  { key: 'fast', label: 'My Meals', icon: 'bolt', area: 'food', href: '/fast-meals' },
  { key: 'describe', label: 'Describe Meal', icon: 'food', area: 'food', href: '/describe' },
  { key: 'quick', label: 'Quick Add', icon: 'pencil', area: 'food', href: '/quick-add' },
  { key: 'water', label: 'Add Water', icon: 'water', area: 'water', href: null },
  { key: 'exercise', label: 'Log Workout', icon: 'run', area: 'training', href: '/log-exercise' },
  { key: 'weight', label: 'Log Weight', icon: 'scale', area: 'body', href: '/log-weight' },
  { key: 'sleep', label: 'Log Sleep', icon: 'bed', area: 'sleep', href: '/sleep' as never },
]

/** Only a food action logs to the sheet's chosen meal; any other leaves no meal set for a later scan. */
export const choosesMeal = (a: { area: Area }): boolean => a.area === 'food'
