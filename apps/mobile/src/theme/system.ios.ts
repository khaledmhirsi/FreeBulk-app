import { PlatformColor } from 'react-native'
import { palette } from './tokens'
import type { SystemColors } from './types'

/**
 * iOS: the system's own semantic colours. They adapt to light/dark, Increase
 * Contrast and elevated (sheet) contexts without the app doing anything — which
 * is exactly what a hardcoded palette can never do.
 */
const IOS: SystemColors = {
  bg: PlatformColor('systemGroupedBackground'),
  bgElevated: PlatformColor('secondarySystemGroupedBackground'),
  bgSunken: PlatformColor('tertiarySystemFill'),
  border: PlatformColor('separator'),
  text: PlatformColor('label'),
  textMuted: PlatformColor('secondaryLabel'),
  textFaint: PlatformColor('tertiaryLabel'),
  tint: PlatformColor('systemBlue'),
  // Content on a systemBlue fill is white in both appearances.
  onTint: palette.white,
  tintContainer: PlatformColor('quaternarySystemFill'),
  onTintContainer: PlatformColor('systemBlue'),
}

export function useSystemColors(_isDark: boolean): SystemColors {
  return IOS
}
