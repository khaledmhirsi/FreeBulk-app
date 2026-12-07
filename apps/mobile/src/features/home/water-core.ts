/** Water's arithmetic. Pure, so the goal and the glass steps are tested without a device. */

const STEP_ML = 250
const MIN_GOAL_ML = 1500
const MAX_GOAL_ML = 4500

/**
 * The day's water goal: 35 ml per kg of body weight (2,500 ml when no weight is known), plus 500 ml
 * on a training day, rounded to the nearest 250 and kept between 1,500 and 4,500.
 */
export function waterGoalMl(input: { weightKg: number | null | undefined; trainingDay: boolean }): number {
  const kg = input.weightKg
  const base = kg != null && Number.isFinite(kg) && kg > 0 ? kg * 35 : 2500
  const ml = Math.round((base + (input.trainingDay ? 500 : 0)) / STEP_ML) * STEP_ML
  return Math.max(MIN_GOAL_ML, Math.min(MAX_GOAL_ML, ml))
}

/**
 * The total a glass is added to or taken from. The level on screen belongs to `shownDate`; a tap
 * that lands on another day (just past midnight, before the screen has turned over) starts from
 * that day's own stored total, so yesterday's water is never written as today's.
 */
export function waterBaseMl(shown: number, shownDate: string, writeDate: string, storedOn: (date: string) => number): number {
  return writeDate === shownDate ? shown : storedOn(writeDate)
}

/**
 * The total one glass more or less makes, or null while the day's stored total is unknown (the game
 * state not read yet, or its read failed): a write then would replace the water already logged.
 * Past the goal is allowed; below zero is not.
 */
export function nudgedWaterMl(loaded: boolean, base: number, by: number): number | null {
  return loaded ? Math.max(0, base + by) : null
}

/**
 * The total on screen: a total a button set that the store has not caught up with yet, but only on
 * the day it was set for. One screen serves every day, so another day's unsaved total is never shown
 * (and never added to) here.
 */
export function shownWaterMl(local: { date: string; ml: number } | null, shown: string, stored: number): number {
  return local && local.date === shown ? local.ml : stored
}
