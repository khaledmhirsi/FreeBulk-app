import { PROTEIN_TOLERANCE_G, type Macros } from './next-up-core'

/** "32 g protein · 410 kcal": the two numbers a suggestion is judged by, rounded once, for display. */
export function addsText(m: Macros): string {
  return `${Math.round(m.protein_g)} g protein · ${Math.round(m.kcal).toLocaleString()} kcal`
}

export function portionText(multiplier: number): string {
  return multiplier === 1 ? '' : multiplier === 0.5 ? 'Half portion' : multiplier === 2 ? 'Double portion' : `${multiplier} portions`
}

/**
 * What a portion does to today's protein gap: "+38 g protein, closes 61% of what's left",
 * or "covers the rest of today's protein" when it closes all of it. Empty once
 * protein is done (or there is no goal): then the row shows only what it adds.
 */
export function closesText(addsProtein_g: number, remainingProtein_g: number | null | undefined): string {
  if (remainingProtein_g == null || remainingProtein_g <= PROTEIN_TOLERANCE_G) return ''
  const share = Math.round((addsProtein_g / remainingProtein_g) * 100)
  return share >= 100
    ? `+${Math.round(addsProtein_g)} g protein, covers the rest of today's protein`
    : `+${Math.round(addsProtein_g)} g protein, closes ${share}% of what's left`
}

/**
 * "1.5× · +64 g protein · 843 kcal · 4 min": one compact list line; the portion prefix only when it is not 1.
 * `estimate` marks a restaurant-style figure so it never reads like a weighed home meal.
 */
export function rowLineText(adds: Macros, multiplier: number, minutes?: number, estimate = false): string {
  return [multiplier === 1 ? '' : `${multiplier}×`, `+${addsText(adds)}`, minutes != null ? `${minutes} min` : '', estimate ? 'estimate' : '']
    .filter(Boolean)
    .join(' · ')
}
