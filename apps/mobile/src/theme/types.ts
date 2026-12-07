import type { ColorValue } from 'react-native'
import type { BrandColors } from './tokens'

/**
 * Semantic colours resolved by the OS: `PlatformColor` system colours on iOS,
 * the Material You palette on Android. Use these for every surface, label and
 * control so dark mode, Increase Contrast and the user's wallpaper all apply.
 */
export interface SystemColors {
  /** Screen background behind grouped content (systemGroupedBackground / surface). */
  bg: ColorValue
  /** Cards and list rows (secondarySystemGroupedBackground / surfaceContainerLow). */
  bgElevated: ColorValue
  /** Wells, chips and tracks inside a card (tertiarySystemFill / surfaceContainerHighest). */
  bgSunken: ColorValue
  /** Hairline separators (separator / outlineVariant). */
  border: ColorValue
  text: ColorValue
  textMuted: ColorValue
  textFaint: ColorValue
  /** Interactive accent (systemBlue / primary). */
  tint: ColorValue
  /** Content placed on a tint fill. */
  onTint: ColorValue
  /** Tonal container for secondary emphasis (tint at low alpha / primaryContainer). */
  tintContainer: ColorValue
  onTintContainer: ColorValue
}

export interface Theme extends SystemColors, BrandColors {
  isDark: boolean
  /** Legacy names kept for SVG artwork: the ring stroke and its track. */
  ring: string
  ringTrack: string
  /** Frosted surfaces for the expo-blur fallback when Liquid Glass is unavailable. */
  glassBg: string
  glassBorder: string
  glassBlur: number
  glassTint: 'dark' | 'light' | 'default'
}
