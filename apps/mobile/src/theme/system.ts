import { fallbackSurfaces } from './tokens'
import type { SystemColors } from './types'

/** Platforms without a system palette (web, tests) get the static fallback. */
export function useSystemColors(isDark: boolean): SystemColors {
  return isDark ? fallbackSurfaces.dark : fallbackSurfaces.light
}
