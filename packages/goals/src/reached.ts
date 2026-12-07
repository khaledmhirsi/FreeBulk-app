/**
 * "Reached" and "to go" on the digits every screen shows: whole target minus
 * whole eaten. Home, the widget, quests and the coach all ask these, so a
 * number on screen and the state beside it can never disagree (149.6 of 150 g
 * reads "150 of 150", so it is reached; 146 of 150 is 4 g to go everywhere).
 */
export function proteinLeft(eaten_g: number, target_g: number): number {
  return Math.max(0, Math.round(target_g) - Math.round(eaten_g))
}

export function proteinReached(eaten_g: number, target_g: number): boolean {
  return Math.round(target_g) > 0 && proteinLeft(eaten_g, target_g) === 0
}

/** Whole kcal still open; negative when over. */
export function kcalRemaining(eatenKcal: number, targetKcal: number): number {
  return Math.round(targetKcal) - Math.round(eatenKcal)
}

export function kcalReached(eatenKcal: number, targetKcal: number): boolean {
  return Math.round(targetKcal) > 0 && kcalRemaining(eatenKcal, targetKcal) <= 0
}
