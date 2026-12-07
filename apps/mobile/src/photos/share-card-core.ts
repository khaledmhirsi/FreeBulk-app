/** The share card's numbers and sizes. No React Native or Expo imports, so it runs under Node. */

export type CardFormat = 'story' | 'post'

/** Export size in pixels: Instagram Story and Post. */
export const CARD_SIZE: Record<CardFormat, { width: number; height: number }> = {
  story: { width: 1080, height: 1920 },
  post: { width: 1080, height: 1350 },
}

/** Pill offsets in export pixels. */
export const PILL_BOTTOM: Record<CardFormat, number> = { story: 340, post: 48 }
export const PILL_SIDE = 65

const whole = (n: number) => (Number.isFinite(n) && n > 0 ? Math.round(n).toLocaleString() : '0')

export function cardValues(t: { kcal: number; protein_g: number; carbs_g: number; fat_g: number }) {
  return { protein: whole(t.protein_g), kcal: whole(t.kcal), carbs: whole(t.carbs_g), fat: whole(t.fat_g) }
}

/**
 * The card is laid out at export size (`CARD_SIZE / pixelRatio` points, so 1080 device pixels wide)
 * and shown shrunk by this factor to fit the available points.
 */
export function previewScale(format: CardFormat, availableWidth: number, availableHeight: number, pixelRatio: number): number {
  const { width, height } = CARD_SIZE[format]
  return Math.min((availableWidth * pixelRatio) / width, (availableHeight * pixelRatio) / height)
}

export function shareMealParams(i: { photoUri: string; kcal: number; protein_g: number; carbs_g: number; fat_g: number }) {
  return { photoUri: i.photoUri, kcal: String(i.kcal), protein: String(i.protein_g), carbs: String(i.carbs_g), fat: String(i.fat_g) }
}
