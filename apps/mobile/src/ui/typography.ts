import { Platform, type TextStyle } from 'react-native'

/**
 * One vocabulary, two native type systems.
 *
 * Variant names are Apple's text styles. On iOS they map to the exact Dynamic
 * Type "Large" (default) sizes; RN scales them with the user's text size the
 * same way UIKit does. No letterSpacing on iOS: San Francisco's size-specific
 * tracking is applied by Core Text itself, and adding more doubles it.
 *
 * On Android each maps to its Material 3 type-scale role (Roboto), so a screen
 * written once reads as native on both.
 */
export type TextVariant =
  | 'largeTitle'
  | 'title1'
  | 'title2'
  | 'title3'
  | 'headline'
  | 'body'
  | 'callout'
  | 'subheadline'
  | 'footnote'
  | 'caption1'
  | 'caption2'

const IOS: Record<TextVariant, TextStyle> = {
  largeTitle: { fontSize: 34, lineHeight: 41, fontWeight: '700' },
  title1: { fontSize: 28, lineHeight: 34, fontWeight: '700' },
  title2: { fontSize: 22, lineHeight: 28, fontWeight: '700' },
  title3: { fontSize: 20, lineHeight: 25, fontWeight: '600' },
  headline: { fontSize: 17, lineHeight: 22, fontWeight: '600' },
  body: { fontSize: 17, lineHeight: 22, fontWeight: '400' },
  callout: { fontSize: 16, lineHeight: 21, fontWeight: '400' },
  subheadline: { fontSize: 15, lineHeight: 20, fontWeight: '400' },
  footnote: { fontSize: 13, lineHeight: 18, fontWeight: '400' },
  caption1: { fontSize: 12, lineHeight: 16, fontWeight: '400' },
  caption2: { fontSize: 11, lineHeight: 13, fontWeight: '400' },
}

// Material 3 type scale: headline / title / body / label roles.
const ANDROID: Record<TextVariant, TextStyle> = {
  largeTitle: { fontSize: 32, lineHeight: 40, fontWeight: '400' }, // headlineLarge
  title1: { fontSize: 28, lineHeight: 36, fontWeight: '400' }, // headlineMedium
  title2: { fontSize: 24, lineHeight: 32, fontWeight: '400' }, // headlineSmall
  title3: { fontSize: 22, lineHeight: 28, fontWeight: '400' }, // titleLarge
  headline: { fontSize: 16, lineHeight: 24, fontWeight: '500', letterSpacing: 0.15 }, // titleMedium
  body: { fontSize: 16, lineHeight: 24, fontWeight: '400', letterSpacing: 0.5 }, // bodyLarge
  callout: { fontSize: 16, lineHeight: 24, fontWeight: '400', letterSpacing: 0.5 }, // bodyLarge
  subheadline: { fontSize: 14, lineHeight: 20, fontWeight: '400', letterSpacing: 0.25 }, // bodyMedium
  footnote: { fontSize: 12, lineHeight: 16, fontWeight: '400', letterSpacing: 0.4 }, // bodySmall
  caption1: { fontSize: 12, lineHeight: 16, fontWeight: '500', letterSpacing: 0.5 }, // labelMedium
  caption2: { fontSize: 11, lineHeight: 16, fontWeight: '500', letterSpacing: 0.5 }, // labelSmall
}

export const typeScale: Record<TextVariant, TextStyle> = Platform.OS === 'ios' ? IOS : ANDROID

/**
 * Metric numerals. iOS: SF Pro Rounded (`ui-rounded` maps to
 * UIFontDescriptorSystemDesignRounded), the face Health and Fitness use for big
 * values. Android: Roboto, which is what Google Fit / Health Connect use.
 */
export const roundedFamily: TextStyle['fontFamily'] = Platform.OS === 'ios' ? 'ui-rounded' : undefined

/** Big metric sizes (hero numbers on cards), outside the text-style ramp. */
export const metricSize = {
  hero: Platform.OS === 'ios' ? 44 : 45,
  large: Platform.OS === 'ios' ? 34 : 36,
  medium: Platform.OS === 'ios' ? 28 : 28,
  small: Platform.OS === 'ios' ? 22 : 22,
} as const
