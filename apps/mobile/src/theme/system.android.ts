import { useMaterialColors } from '@expo/ui/jetpack-compose'
import { useMemo } from 'react'
import type { SystemColors } from './types'

/**
 * Android: the Material 3 palette. On Android 12+ it is derived from the user's
 * wallpaper (Material You); below that it is the M3 baseline. Brand identity
 * colours (macros, uncertainty, safety) deliberately do NOT follow the
 * wallpaper — protein is always the same blue.
 */
export function useSystemColors(isDark: boolean): SystemColors {
  const m = useMaterialColors({ colorScheme: isDark ? 'dark' : 'light' })
  return useMemo(
    () => ({
      // Light: white cards on a tinted page. Dark: Material 3 lifts cards above the page, never below it.
      bg: isDark || m.surfaceContainerLowest === m.surface ? m.surface : m.surfaceContainer,
      bgElevated: isDark ? m.surfaceContainerHigh : m.surfaceContainerLowest,
      bgSunken: m.surfaceContainerHighest,
      border: m.outlineVariant,
      text: m.onSurface,
      textMuted: m.onSurfaceVariant,
      textFaint: m.outline,
      tint: m.primary,
      onTint: m.onPrimary,
      tintContainer: m.primaryContainer,
      onTintContainer: m.onPrimaryContainer,
    }),
    [m, isDark],
  )
}
