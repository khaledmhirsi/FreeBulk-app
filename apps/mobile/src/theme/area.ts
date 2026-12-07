import { palette, type BrandColors } from './tokens'

export type Area = 'protein' | 'food' | 'water' | 'sleep' | 'training' | 'body'

export const AREAS: readonly Area[] = ['protein', 'food', 'water', 'sleep', 'training', 'body']

/** Each area's identity colour is an existing brand key. */
const KEY = {
  protein: 'protein',
  food: 'nutrition',
  water: 'sodium',
  sleep: 'indigo',
  training: 'activity',
  body: 'body',
} as const

export const areaColor = (theme: BrandColors, area: Area): string => theme[KEY[area]]

export const areaSoft = (theme: BrandColors, area: Area): string => theme.areaSoft[area]

/** WCAG relative luminance of a #RRGGBB colour. */
function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const v = parseInt(hex.slice(i, i + 2), 16) / 255
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!
}

export const contrastRatio = (a: string, b: string) => {
  const [x, y] = [luminance(a), luminance(b)]
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05)
}

/**
 * The label colour (text or symbol) on an area's fill, per scheme: white where white reaches 4.5:1,
 * else the dark label (Ruling R20). Light-mode green, sky, orange and teal are too light for white.
 */
export const onArea = (theme: BrandColors, area: Area): string =>
  contrastRatio(palette.white, areaColor(theme, area)) >= 4.5 ? palette.white : theme.onAreaInk
