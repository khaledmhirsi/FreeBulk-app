/**
 * The design system, as typed tokens.
 *
 * SPEC-ui.md §4. This is the ONLY file in the app allowed to contain a hex
 * colour — an ESLint rule enforces it. That is not tidiness: a hardcoded colour
 * is a colour that silently ignores dark mode and never gets contrast-checked.
 *
 * Surfaces and text are NOT defined here any more: on iOS they come from the
 * system (`PlatformColor('systemGroupedBackground')`, `label`, …) and on Android
 * from the wallpaper-derived Material palette, so they follow the OS exactly.
 * What lives here is what the OS cannot know: brand identity colours, the
 * Health-style category tints, and hex mirrors that SVG artwork and widgets
 * need.
 *
 * THE COLOUR RULE THAT MATTERS MOST:
 *
 *   Red on the body is training. Red with an icon is safety.
 *
 * Muscle red (`muscle.*`) appears only on the body map figures. Safety red is
 * never for food, never for a missed goal, never for a number being "bad".
 *
 * Uncertainty is VIOLET — an invitation to check, not a scold. A scolding colour
 * is what makes people switch the indicator off, which defeats the entire point
 * of having one.
 */

import { Platform } from 'react-native'
import { iosBeforeGlass, minTapTarget } from './platform-core'
import type { Area } from './area'

export const palette = {
  // Neutrals
  ink900: '#0B0B0F',
  ink800: '#16161C',
  ink700: '#22222B',
  ink600: '#3A3A46',
  ink500: '#5C5C6B',
  ink400: '#8A8A99',
  ink300: '#B8B8C4',
  ink200: '#DCDCE4',
  ink100: '#EFEFF3',
  ink50: '#F7F7FA',
  white: '#FFFFFF',
  black: '#000000',

  // Macro identity. These are IDENTITY colours: one macro, one hue, everywhere.
  // They never double as status.
  protein: '#3E7BFA',
  carbs: '#F2A93B',
  fat: '#7B5EA7',

  // Uncertainty. Violet, deliberately not amber and never red.
  uncertain: '#8B7BD8',
  uncertainBg: '#F1EEFB',

  // Safety only. If you are reaching for this and it is not a safety warning,
  // you want `uncertain` or a neutral.
  safety: '#D5453B',
  safetyBg: '#FDEDEC',

  // Success is quiet on purpose. Logging a meal is not an achievement to
  // celebrate; it is a thing you did.
  affirm: '#2E9E6B',
} as const

/**
 * Brand colours resolved per colour scheme. Hex strings on purpose: SVG rings,
 * charts and widgets need concrete values.
 */
export interface BrandColors {
  protein: string
  carbs: string
  fat: string
  uncertain: string
  uncertainBg: string
  safety: string
  safetyBg: string
  affirm: string
  /**
   * Health-style category tints — the coloured SF Symbol at the top of each
   * highlight card. Identity, never status. Apple's system hues, minus red
   * (Health uses red for Heart; here red is safety-only) and minus purple
   * (too close to the uncertainty violet).
   */
  nutrition: string
  activity: string
  body: string
  goal: string
  indigo: string
  fiber: string
  sodium: string
  neutral: string
  /** SVG-safe neutrals that mirror the system label / track colours. */
  ink: string
  inkMuted: string
  /** The dark label on an area fill white cannot reach 4.5:1 on (onArea in area.ts picks it). */
  onAreaInk: string
  track: string
  card: string
  canvas: string
  /** Soft card background per area of the day: the area colour blended over the card surface. */
  areaSoft: Record<Area, string>
  /** Soft chip backgrounds for the two macros that are not areas, mixed the same way as areaSoft. */
  carbsSoft: string
  fatSoft: string
  /** Body map figures. Never on text, toasts or buttons. */
  muscle: {
    ramp: readonly [string, string, string, string, string]
    /** 88 percent of each ramp step over black (muscle.test.ts proves it). */
    rampLip: readonly [string, string, string, string, string]
    unfilled: string
    unfilledLip: string
    outline: string
    skin: string
    blinkPeak: string
    /** Share of a step's colour kept when the map dims it. */
    dimKeep: number
  }
  /** The house ChunkyButton fill and its 4 pt edge. White text on chunky is 4.5:1 or better. */
  chunky: string
  chunkyEdge: string
  /** Text links. Protein blue stays for data. */
  link: string
}

export const brandLight: BrandColors = {
  protein: palette.protein,
  carbs: palette.carbs,
  fat: palette.fat,
  uncertain: palette.uncertain,
  uncertainBg: palette.uncertainBg,
  safety: palette.safety,
  safetyBg: palette.safetyBg,
  affirm: palette.affirm,
  nutrition: '#34C759',
  activity: '#FF9500',
  body: '#30B0C7',
  goal: '#007AFF',
  indigo: '#5856D6',
  fiber: '#00C7BE',
  sodium: '#32ADE6',
  neutral: '#8E8E93',
  ink: '#000000',
  inkMuted: '#6C6C70',
  onAreaInk: '#000000',
  track: '#E5E5EA',
  card: '#FFFFFF',
  canvas: '#F2F2F7',
  // 14 percent of each area colour over #FFFFFF.
  areaSoft: {
    protein: '#E4EDFE',
    food: '#E3F7E8',
    water: '#E2F4FC',
    sleep: '#E8E7F9',
    training: '#FFF0DB',
    body: '#E2F4F7',
  },
  carbsSoft: '#FDF3E4',
  fatSoft: '#EDE8F3',
  muscle: {
    ramp: ['#FFBDBD', '#FF9696', '#FF6E6E', '#FF4B4B', '#E02E2E'],
    rampLip: ['#E0A6A6', '#E08484', '#E06161', '#E04242', '#C52828'],
    unfilled: '#E5E5E5',
    unfilledLip: '#CECECE',
    outline: '#3C3C3C',
    skin: '#F1F1F1',
    blinkPeak: '#E02E2E',
    dimKeep: 0.05,
  },
  chunky: '#2563EB',
  chunkyEdge: '#1D4ED8',
  link: '#0A63D6',
}

/**
 * [VERIFY] Designed to AA targets on the system dark backgrounds; the M7
 * contrast sweep must run over this matrix in CI, not by eye.
 */
export const brandDark: BrandColors = {
  protein: '#6E9BFF',
  carbs: '#F5BC63',
  fat: '#A288CC',
  uncertain: '#A99AE6',
  uncertainBg: '#241F38',
  safety: '#F0655B',
  safetyBg: '#3A1E1C',
  affirm: '#4FBE8C',
  nutrition: '#30D158',
  activity: '#FF9F0A',
  body: '#40CBE0',
  goal: '#0A84FF',
  indigo: '#5E5CE6',
  fiber: '#63E6E2',
  sodium: '#64D2FF',
  neutral: '#8E8E93',
  ink: '#FFFFFF',
  inkMuted: '#AEAEB2',
  onAreaInk: '#000000',
  track: '#2C2C2E',
  card: '#1C1C1E',
  canvas: '#000000',
  // 22 percent of each area colour over #1C1C1E (sleep 12 percent: 22 fails 3:1).
  areaSoft: {
    protein: '#2E3850',
    food: '#20442B',
    water: '#2C4450',
    sleep: '#242436',
    training: '#4E391A',
    body: '#244349',
  },
  carbsSoft: '#4C3F2D',
  fatSoft: '#393444',
  muscle: {
    ramp: ['#9A2638', '#C02C40', '#DC3646', '#F44C52', '#FF6A64'],
    rampLip: ['#882131', '#A92738', '#C2303E', '#D74348', '#E05D58'],
    unfilled: '#3A3A40',
    unfilledLip: '#2C2C31',
    outline: '#55555E',
    skin: '#3A3A42',
    blinkPeak: '#FFD6DA',
    dimKeep: 0.15,
  },
  chunky: '#2563EB',
  chunkyEdge: '#1D4ED8',
  link: '#5AA2FF',
}

/**
 * Fallback surfaces for platforms without a system palette (web, tests) and the
 * Material 3 baseline Android uses before Material You is available.
 */
export const fallbackSurfaces = {
  light: {
    bg: '#F2F2F7',
    bgElevated: '#FFFFFF',
    bgSunken: '#E9E9EE',
    border: '#C6C6C8',
    text: '#000000',
    textMuted: '#6C6C70',
    textFaint: '#A1A1A6',
    tint: '#007AFF',
    onTint: '#FFFFFF',
    tintContainer: '#E3EEFF',
    onTintContainer: '#00285C',
  },
  dark: {
    bg: '#000000',
    bgElevated: '#1C1C1E',
    bgSunken: '#2C2C2E',
    border: '#38383A',
    text: '#FFFFFF',
    textMuted: '#AEAEB2',
    textFaint: '#636366',
    tint: '#0A84FF',
    onTint: '#FFFFFF',
    tintContainer: '#0B2A52',
    onTintContainer: '#D6E4FF',
  },
} as const

/** Camera chrome sits on live video, so it is fixed light-on-dark in both schemes. */
export const cameraChrome = {
  label: '#FFFFFF',
  labelDim: 'rgba(255,255,255,0.78)',
  scrim: 'rgba(0,0,0,0.38)',
  shutterRing: 'rgba(255,255,255,0.92)',
  shutterFill: '#FFFFFF',
  black: '#000000',
} as const

/** 4pt base scale. Every margin in the app is one of these. */
export const space = {
  xs: 4,
  sm: 8,
  md: 12,
  lg: 16,
  xl: 24,
  xxl: 32,
  xxxl: 48,
} as const

/**
 * The tab screens' layout, defined once. Home, Food, Workouts and Progress take every edge and
 * every vertical gap from here, so cards line up and the rhythm is the same on each tab.
 */
export const layout = {
  /** Screen edge to card edge, left and right. */
  screen: space.lg,
  /** Top of the scrolling content: under the pinned day header, or under the bar where there is none. */
  top: space.sm,
  /** Between two cards. */
  cardGap: space.md,
  /** Above a section title. */
  sectionGap: space.xl,
  /** Between a section title and its content. */
  titleGap: space.sm,
  /** A section title's text sits this far inside the card edge. */
  titleInset: 0,
  /** Inside a card, all four sides. */
  cardPadding: space.lg,
} as const

export const radius = {
  sm: 8,
  md: 12,
  lg: 16,
  /** iOS 26 inset-grouped list sections and Health cards. */
  card: 26,
  xl: 24,
  pill: 999,
} as const

/**
 * @deprecated Legacy type ramp, kept only until every screen has moved to
 * `src/ui/Text` (which uses the platform's own type scale).
 */
export const type = {
  hero: { fontSize: 56, fontWeight: '700' as const, letterSpacing: -1.5 },
  title: { fontSize: 28, fontWeight: '700' as const, letterSpacing: -0.5 },
  heading: { fontSize: 20, fontWeight: '600' as const },
  body: { fontSize: 16, fontWeight: '400' as const },
  bodyStrong: { fontSize: 16, fontWeight: '600' as const },
  label: { fontSize: 14, fontWeight: '500' as const },
  caption: { fontSize: 13, fontWeight: '400' as const },
  micro: { fontSize: 11, fontWeight: '500' as const, letterSpacing: 0.3 },
} as const

/**
 * Motion durations, in ms.
 *
 * Every one of these is multiplied by the motionScale from the Reduce Motion
 * context (1 or 0). At 0 the transforms become opacity crossfades and nothing
 * loops — the result reveal must still communicate arrival without movement.
 */
export const motion = {
  instant: 90,
  fast: 160,
  base: 240,
  slow: 380,
  reveal: 520,
  ring: 900,
} as const

/** Minimum tap target: 48 dp on Android, 44 pt on iOS. Anything smaller MUST set hitSlop. */
export const MIN_TAP_TARGET = minTapTarget(Platform.OS)

/** iOS 18 and older: bordered buttons in place of glass ones, and a bar material under a transparent navigation bar. */
export const IOS_PRE_GLASS = iosBeforeGlass(Platform.OS, Platform.Version)

/** Plain black and white for SVG shading (a darker lip under a shape, a light face on top), used at low opacity in both themes. */
export const svgShade = '#000000'
export const svgShine = '#FFFFFF'
