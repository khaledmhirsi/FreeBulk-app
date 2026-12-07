import type { LoggedMeal } from '@nutai/core-schema'
import { recomputeAfterEdit } from '@nutai/pipeline'
import { logNow } from '../../data/log-day'
import { db, deleteMeal, localDate, logMeal, logMealAgain, logSavedMeal, putSetting, saveMealTemplate, setting } from '../../data/repo'
import { loadToday } from '../../data/today'
import { openNutritionDb } from '../../db/expo-adapter'
import { resolveFastMeals } from './fast-meals'
import { nextUp, rankCandidates, type Macros, type NextUp, type NextUpInput } from './next-up-core'
import {
  fastMealLogCountsCore,
  fastOption,
  latestWeightKgCore,
  loggedSlotsCore,
  mergeOptions,
  recentOptionsCore,
  savedOptionsCore,
  usualSlotsCore,
  type MealOption,
} from './options-core'
import { pickStapleMeals, stapleUnitFor, type PortionRow, type StapleUnit } from './staples-core'

/** The app-side half of the coach: reads the live databases, writes through repo.ts. */

let fastOpening: Promise<MealOption[]> | null = null

/** The library resolved against the bundled corpus. Static for the life of the app, so resolved once. */
export function fastMealOptions(): Promise<MealOption[]> {
  fastOpening ??= openNutritionDb()
    .then((nutrition) => resolveFastMeals(nutrition))
    .then((r) => r.meals.map(fastOption))
    .catch((e: unknown) => {
      fastOpening = null
      throw e
    })
  return fastOpening
}

// ---------------------------------------------------------------------------
// Pinned fast meals
// ---------------------------------------------------------------------------

const PINNED_KEY = 'coach.pinnedFastMeals'
const pinListeners = new Set<() => void>()

/** Pinning moves no logged number, so it has its own signal rather than `emitLogChanged`. */
export function onPinsChanged(cb: () => void): () => void {
  pinListeners.add(cb)
  return () => {
    pinListeners.delete(cb)
  }
}

export async function pinnedFastMealIds(): Promise<string[]> {
  try {
    const ids: unknown = JSON.parse(await setting(PINNED_KEY, '[]'))
    return Array.isArray(ids) ? ids.filter((id): id is string => typeof id === 'string') : []
  } catch {
    return []
  }
}

/** Pin or unpin a library meal. Resolves to whether it is pinned now. */
export async function togglePinnedFastMeal(id: string): Promise<boolean> {
  const ids = await pinnedFastMealIds()
  const pinned = !ids.includes(id)
  await putSetting(PINNED_KEY, JSON.stringify(pinned ? [...ids, id] : ids.filter((i) => i !== id)))
  for (const cb of pinListeners) cb()
  return pinned
}

export interface CoachState {
  /** Everything the engine was given, so a screen can re-rank a subset (`rankCandidates`). */
  input: NextUpInput<MealOption>
  next: NextUp<MealOption>
  /** The whole library, each option carrying whether the user pinned it. */
  fast: MealOption[]
}

export async function loadCoach(now = Date.now()): Promise<CoachState> {
  const h = await db()
  const date = localDate(now)
  const [today, pinned, saved, recent, usualSlots, loggedSlotsToday, library] = await Promise.all([
    // The same read Home shows, so "remaining" here can never disagree with the rings.
    loadToday(date, now),
    pinnedFastMealIds(),
    savedOptionsCore(h),
    recentOptionsCore(h, date),
    usualSlotsCore(h, date),
    loggedSlotsCore(h, date),
    // A missing corpus must not take the user's own meals down with it.
    fastMealOptions().catch(() => []),
  ])

  const fast = library.map((o) => (pinned.includes(o.fast!.id) ? { ...o, pinned: true } : o))

  const { goal, budget, totals } = today
  const target: Macros | null =
    goal && budget ? { kcal: budget.targetKcal, protein_g: goal.protein_g, carbs_g: goal.carbs_g, fat_g: goal.fat_g } : null
  const remaining: Macros | null = target && {
    kcal: target.kcal - totals.kcal,
    protein_g: target.protein_g - totals.protein_g,
    carbs_g: target.carbs_g - totals.carbs_g,
    fat_g: target.fat_g - totals.fat_g,
  }

  // The per-meal protein ceiling scales with body weight; without a weigh-in the engine uses its fixed cap.
  const bodyWeightKg = await latestWeightKgCore(h)

  const input: NextUpInput<MealOption> = {
    remaining,
    target,
    bodyWeightKg,
    hour: new Date(now).getHours(),
    usualSlots,
    loggedSlotsToday,
    goal: goal?.goalType ?? 'maintain',
    candidates: mergeOptions(saved, fast, recent),
  }
  return { input, next: nextUp(input), fast }
}

const scaledRows = (option: MealOption, multiplier: number) => option.rows.map((r) => ({ ...r, grams: r.grams * multiplier }))

/**
 * Log an option at a portion. One portion of a saved or recent meal goes
 * through the same calls Saved Meals and "Log again" use; anything else is
 * logged as its rows with scaled grams. Every path ends in repo.ts, which emits
 * the log-changed signal that Health sync, widgets and open screens follow.
 */
export async function logOption(option: MealOption, multiplier: number, now = logNow()): Promise<number> {
  if (multiplier === 1 && option.savedMealId != null) return logSavedMeal(option.savedMealId, now)
  if (multiplier === 1 && option.recentMealId != null) return logMealAgain(option.recentMealId, now)

  const meal: LoggedMeal = {
    id: `${option.key}-${now}`,
    loggedAt: new Date(now).toISOString(),
    ingredients: scaledRows(option, multiplier),
    portionEatenFraction: 1,
    engineId: option.source === 'fast' ? 'fast-meal' : 'saved-meal',
    promptVersion: null,
    schemaVersion: null,
    clampFlags: [],
  }
  const { totals, mealBand } = recomputeAfterEdit(meal, [])
  return logMeal(
    { isFood: true, refusalReason: null, items: [], meal, totals, mealBand, questions: [], clampFlags: [], zeroHitCount: 0 },
    null,
    null,
    now,
  )
}

/** Undo for `logOption`. */
export async function undoLog(mealId: number): Promise<void> {
  await deleteMeal(mealId)
}

export async function saveOption(option: MealOption, multiplier: number): Promise<number> {
  return saveMealTemplate(option.name, scaledRows(option, multiplier))
}

/**
 * The meals the staples list is built from: pinned, then most logged, else the
 * library meals that best fit a whole day of this user's targets.
 */
export async function loadStapleMeals(
  now = Date.now(),
): Promise<{ meals: MealOption[]; own: boolean; toppedUp: boolean; units: Map<string, StapleUnit> }> {
  const { input, fast } = await loadCoach(now)
  // A fresh day, not what is left this afternoon: the shop is for the days ahead.
  const ranked = rankCandidates({ ...input, remaining: input.target, hour: 0, loggedSlotsToday: [], candidates: fast }).map((s) => s.candidate)
  const byFit = [...ranked, ...fast.filter((o) => !ranked.includes(o))]
  const counts = await fastMealLogCountsCore(await db(), fast.map((o) => o.fast!), localDate(now))
  const picked = pickStapleMeals(
    byFit.map((o) => o.fast!),
    new Set(fast.filter((o) => o.pinned).map((o) => o.fast!.id)),
    counts,
  )
  const meals = picked.meals.map((m) => fast.find((o) => o.fast === m)!)
  return { own: picked.own, toppedUp: picked.toppedUp, meals, units: await stapleUnits(meals).catch(() => new Map()) }
}

/** How each food on the list is bought, from the corpus's portion rows. A food without one is listed by weight. */
async function stapleUnits(meals: readonly MealOption[]): Promise<Map<string, StapleUnit>> {
  const ids = [...new Set(meals.flatMap((m) => m.rows.map((r) => r.sourceFoodId).filter((id): id is string => id != null)))]
  if (ids.length === 0) return new Map()
  const rows = await (await openNutritionDb()).all<PortionRow & { food_id: number }>(
    `SELECT food_id, measure_unit, amount, gram_weight FROM food_portions WHERE food_id IN (${ids.map(() => '?').join(',')})`,
    ids.map(Number),
  )
  const units = new Map<string, StapleUnit>()
  for (const id of ids) {
    const unit = stapleUnitFor(rows.filter((r) => String(r.food_id) === id))
    if (unit) units.set(id, unit)
  }
  return units
}
