import { migrate, type DbAdapter } from '@nutai/db-adapter'
import {
  ACTIVITY_MULTIPLIERS,
  carbsRemainder,
  type ActivityLevel,
  type Goal,
  type MacroTargets,
  type Sex,
  type WeightPoint,
} from '@nutai/goals'
import { Directory, Paths } from 'expo-file-system'
import Storage from 'expo-sqlite/kv-store'
import { attemptAll, ERASE_PLAN, eraseFailureMessage } from './erase-core'
import { localDate, slotFor, stampSlot } from './date-utils'
import { emitLogChanged } from './events'
import { logNow } from './log-day'
import { logSlot, setLogSlot } from './log-slot'
import { adoptDraftCore } from '../scan/capture-core'
import { runAdaptiveCore, type AdaptiveOutcome } from './adaptive-core'
import { currentPhaseCore, learnedTdeeCore, setAdaptiveCore, startPhaseCore, undoPhaseCore, type Replan, type StartedPhase } from '../onboarding/replan-core'
import {
  deleteExerciseCore,
  dayTotalsCore,
  restoreExerciseCore,
  workoutLogCore,
  type DayExercise,
  type DayTotals,
  type ExerciseSnapshot,
  type WorkoutLog,
} from './today-core'
import {
  deleteMealCore,
  getMealCore,
  logAgainCore,
  mealIngredientsCore,
  mealTitlesForDayCore,
  quickAddCore,
  recentMealsCore,
  sameAsYesterdayCore,
  removeItemCore,
  restoreItemGramsCore,
  restoreMealCore,
  setItemGramsCore,
  setMealSlotCore,
  type MealDetail,
  type ItemGrams,
  type MealItem,
  type MealSnapshot,
  type QuickAddInput,
  type RecentMeal,
  type SameAsYesterday,
} from './meals-core'
import { loadPreferencesCore, setPreferenceCore, type Preferences } from './preferences-core'
import { clearCredential } from '../inference/credentials'
import { openNutritionDb, openUserDb } from '../db/expo-adapter'
import { repairFoodSnapshotsOnce } from './repair-core'
import type { IngredientRow } from '@nutai/core-schema'
import {
  deleteSavedMealCore,
  listSavedMealsCore,
  logSavedMealCore,
  restoreSavedMealCore,
  saveMealTemplateCore,
  SavedMealNotFoundError,
  uncountSavedMealUseCore,
  type SavedMealRecord,
} from './saved-meals-core'

export { localDate, slotFor, SavedMealNotFoundError }
export type { SavedMealRecord }

/**
 * The read/write layer over `user.db`.
 *
 * Every screen goes through here rather than holding its own SQL, so the
 * invariants live in one place: goals are append-only, day totals are always
 * derived from log_items rather than stored, and the adaptive loop can never run
 * on days it should not admit.
 */

/**
 * The OPENING is cached, not the opened handle: at launch the background
 * services, Home, the adaptive check and the reminder planner all call db()
 * before the first open resolves. Caching only the handle gave each of them its
 * own connection, and their concurrent writes failed with "database is locked".
 */
let opening: Promise<DbAdapter> | null = null

export function db(): Promise<DbAdapter> {
  opening ??= (async () => {
    const handle = await openUserDb()
    await migrate(handle, Date.now())
    // Installs onboarded before `units` was a settings key: log-weight read the key,
    // found nothing, and showed pounds to metric users. Copy the profile's choice once.
    await handle.run(
      `INSERT OR IGNORE INTO settings (key, value) SELECT 'units', units FROM user_profile WHERE id = 1`,
    )
    // Pre-fix Food Search rows were stored portion-scaled; re-read them from the corpus once.
    // A failure must never block opening the diary: the unset flag retries next launch.
    await repairFoodSnapshotsOnce(handle, openNutritionDb).catch(() => {})
    return handle
  })().catch((e: unknown) => {
    // A failed open must not be cached forever; the next caller retries.
    opening = null
    throw e
  })
  return opening
}


/**
 * Wipe every local trace and send the app back to the first onboarding screen.
 *
 * What counts is ERASE_PLAN (erase-core.ts, under test): user tables, every
 * provider's Keychain slot, meal photos, backup exports, kv-store keys. The
 * bundled nutrition corpus is left alone — it is a read-only build artifact,
 * not user data. Every step is attempted even if one fails; then it throws with
 * a message naming what is left (eraseFailureMessage) so a half-erase is never reported as done.
 */
export async function resetEverything(): Promise<void> {
  const failures = await attemptAll([
    // First, while the ledger of what this app wrote to Apple Health still exists: the
    // table wipe below destroys it, and the samples would then stay in Health for good.
    // Lazy import: health/sync imports this module.
    async () => (await import('../health/sync')).removeAllWrittenSamples(),
    ...ERASE_PLAN.credentialProviders.map((p) => () => clearCredential(p)),
    ...ERASE_PLAN.directories.map((d) => () => {
      const dir = new Directory(d.root === 'document' ? Paths.document : Paths.cache, d.name)
      if (dir.exists) dir.delete()
    }),
    async () => {
      const h = await db()
      // Deleted rows are overwritten with zeros, not left in the file's free pages (user.db is in the device backup).
      await h.exec('PRAGMA secure_delete = ON').catch(() => undefined)
      await h.transaction(async (tx) => {
        for (const t of ERASE_PLAN.tables) {
          // A missing table is not an error here — an interrupted migration should
          // still be resettable, which is exactly when someone reaches for this.
          try {
            await tx.run(`DELETE FROM ${t}`)
          } catch {
            /* table absent */
          }
        }
      })
    },
    ...ERASE_PLAN.kvKeys.map((k) => () => Storage.removeItem(k)),
  ])

  emitLogChanged('reset')
  const message = eraseFailureMessage(failures)
  if (message) throw new Error(message)
}

// ---------------------------------------------------------------------------
// Goals
// ---------------------------------------------------------------------------

export interface CurrentGoal {
  goalType: Goal
  targetKcal: number
  targetRawKcal: number
  floorApplied: boolean
  protein_g: number
  fat_g: number
  carbs_g: number
  bmr: number
  tdee: number
  adaptive: boolean
  effectiveFrom: number
}

/**
 * The goal in force right now.
 *
 * `goals` is append-only, so "current" means the newest row — and a historical
 * day can still be read against whichever row was in force that day. Recomputing
 * March against August's target would silently rewrite whether someone hit their
 * goal three months ago.
 */
export async function currentGoal(): Promise<CurrentGoal | null> {
  const h = await db()
  const row = await h.get<{
    goal_type: string
    target_kcal: number
    target_raw_kcal: number
    floor_applied: number
    protein_g: number
    fat_g: number
    carbs_g: number
    bmr: number
    tdee: number
    adaptive: number
    effective_from: number
  }>('SELECT * FROM goals ORDER BY effective_from DESC, id DESC LIMIT 1')

  if (!row) return null
  return {
    goalType: row.goal_type as Goal,
    targetKcal: row.target_kcal,
    targetRawKcal: row.target_raw_kcal,
    floorApplied: row.floor_applied === 1,
    protein_g: row.protein_g,
    fat_g: row.fat_g,
    // Re-derived, never read back raw: goals stored before macros were rounded
    // would otherwise show 233 g here and 234 g wherever carbs is the remainder.
    carbs_g: carbsRemainder(row.target_kcal, row.protein_g, row.fat_g),
    bmr: row.bmr,
    tdee: row.tdee,
    adaptive: row.adaptive === 1,
    effectiveFrom: row.effective_from,
  }
}

/** A stored birth month or day, or null when it was never stored (profiles from before the full date). */
export function birthPartFrom(value: string): number | null {
  const n = Number.parseInt(value, 10)
  return Number.isInteger(n) && n >= 1 && n <= 31 ? n : null
}

export async function setting(key: string, fallback = ''): Promise<string> {
  const h = await db()
  const row = await h.get<{ value: string }>('SELECT value FROM settings WHERE key = ?', [key])
  return row?.value ?? fallback
}

export async function putSetting(key: string, value: string): Promise<void> {
  const h = await db()
  await h.run('INSERT OR REPLACE INTO settings (key, value) VALUES (?,?)', [key, value])
}

/**
 * Whether a hand edit leaves the adaptive loop running: only when the calorie
 * number shown is unchanged, i.e. protein or fat alone was edited.
 */
export function keepsAdaptive(base: CurrentGoal, targetKcal: number): boolean {
  return base.adaptive && Math.round(targetKcal) === Math.round(base.targetKcal)
}

/** Manual target override from Edit Goals. */
export async function overrideTargets(
  next: { targetKcal: number; macros: MacroTargets },
  base: CurrentGoal,
  now: number,
): Promise<void> {
  const h = await db()
  const keep = keepsAdaptive(base, next.targetKcal)
  await h.run(
    `INSERT INTO goals
       (effective_from, goal_type, rate_lb_per_week, target_kcal, target_raw_kcal,
        floor_applied, protein_g, fat_g, carbs_g, bmr, tdee, adaptive)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`,
    [
      now,
      base.goalType,
      null,
      // Calories untouched: carry the plan's own numbers over, so the adaptive
      // loop still sees the offset and the floor it started from.
      keep ? base.targetKcal : next.targetKcal,
      keep ? base.targetRawKcal : next.targetKcal,
      keep && base.floorApplied ? 1 : 0,
      next.macros.protein_g,
      next.macros.fat_g,
      next.macros.carbs_g,
      base.bmr,
      base.tdee,
      // A hand-set CALORIE target turns the adaptive loop OFF. Silently
      // overwriting a number the user deliberately chose is the fastest way to
      // lose their trust in every other number.
      keep ? 1 : 0,
    ],
  )
  emitLogChanged('goal')
}

/** The current phase: goal type, the pace it started with (lb/week, null if none) and since when. */
export async function currentPhase() {
  return currentPhaseCore(await db())
}

/** What Change Goal needs besides the current goal: the profile and the best expenditure estimate. */
export async function replanContext(): Promise<{
  sex: Sex
  birthYear: number | null
  birthMonth: number | null
  birthDay: number | null
  heightCm: number | null
  activity: ActivityLevel
  learnedTdee: number | null
}> {
  const h = await db()
  const birthPart = async (key: string) => birthPartFrom(await setting(key))
  const p = await h.get<{ sex: string | null; birth_year: number | null; height_cm: number | null; activity_level: string | null }>(
    'SELECT sex, birth_year, height_cm, activity_level FROM user_profile WHERE id = 1',
  )
  return {
    sex: p?.sex === 'male' || p?.sex === 'female' ? p.sex : 'unspecified',
    birthYear: p?.birth_year ?? null,
    birthMonth: await birthPart('profile.birthMonth'),
    birthDay: await birthPart('profile.birthDay'),
    heightCm: p?.height_cm ?? null,
    activity: p?.activity_level && p.activity_level in ACTIVITY_MULTIPLIERS ? (p.activity_level as ActivityLevel) : 'moderate',
    learnedTdee: await learnedTdeeCore(h),
  }
}

/** Start a new phase: one goals row from now plus the goal weight, in one transaction. Returns what Undo needs. */
export async function startPhase(plan: Replan, now: number): Promise<StartedPhase> {
  const started = await startPhaseCore(await db(), plan, now)
  emitLogChanged('goal')
  return started
}

export async function undoStartPhase(started: StartedPhase): Promise<void> {
  await undoPhaseCore(await db(), started)
  emitLogChanged('goal')
}

/** Profile's adapt switch: the current targets again, with only the adaptive flag changed. */
export async function setAdaptive(on: boolean, now: number): Promise<void> {
  await setAdaptiveCore(await db(), on, now)
  emitLogChanged('goal')
}

// ---------------------------------------------------------------------------
// Day totals
// ---------------------------------------------------------------------------

export type { DayTotals }

/** Derived from log_items on every read, never stored. See today-core.ts. */
export async function dayTotals(date: string): Promise<DayTotals> {
  return dayTotalsCore(await db(), date)
}

// ---------------------------------------------------------------------------
// Meals
// ---------------------------------------------------------------------------

/**
 * Persist a reviewed scan. One transaction: the meal row, every ingredient with
 * its per-100 g snapshot copied in (never re-looked-up live), and the cost
 * ledger entry with REAL token counts. analysis_status lands as 'complete',
 * which is what dayTotals reads — logging is what makes the Today ring move.
 */
export async function logMeal(
  result: import('@nutai/pipeline').ScanResult,
  meta: {
    provider: string
    model: string
    inputTokens: number
    outputTokens: number
    costUsd: number
  } | null,
  photoUri: string | null,
  now: number,
  slot: string | null = logSlot(),
): Promise<number> {
  const h = await db()
  const date = localDate(now)
  const stamp = stampSlot(now, slot)
  // `now` can be a past day viewed on Summary; when the row is made (and paid for) is the real time.
  const madeAt = Date.now()

  const mealId = await h.transaction(async (tx) => {
    // A photo scan already has a draft row (the capture queue): logging completes
    // it, so Home never shows the meal twice — once pending, once logged.
    const adopted = await adoptDraftCore(tx, photoUri, {
      loggedAt: now,
      portionEatenFraction: result.meal.portionEatenFraction,
      engineId: result.meal.engineId,
      promptVersion: result.meal.promptVersion,
      schemaVersion: result.meal.schemaVersion,
      clampFlagsJson: JSON.stringify(result.clampFlags ?? []),
      slot,
    })
    const mealId =
      adopted ??
      Number(
        (
          await tx.run(
            `INSERT INTO meals (logged_at, local_date, meal_slot, slot_chosen, photo_uri, portion_eaten_fraction,
                                analysis_status, engine_id, prompt_version, schema_version,
                                clamp_flags_json, created_at)
             VALUES (?,?,?,?,?,?,'complete',?,?,?,?,?)`,
            [
              now,
              date,
              // Not unit-testable (expo-sqlite, expo-file-system): covered by stampSlot and adoptDraftCore tests.
              stamp.meal_slot,
              stamp.slot_chosen,
              photoUri,
              result.meal.portionEatenFraction,
              result.meal.engineId,
              result.meal.promptVersion,
              result.meal.schemaVersion,
              JSON.stringify(result.clampFlags ?? []),
              madeAt,
            ],
          )
        ).lastInsertRowId,
      )

    let sort = 0
    for (const row of result.meal.ingredients) {
      const foodId = row.sourceFoodId == null ? null : Number(row.sourceFoodId)
      await tx.run(
        `INSERT INTO log_items (meal_id, matched_food_id, matched_food_source, raw_model_label,
                                display_name, grams, gram_pathway, portion_source,
                                snap_energy_kcal, snap_protein_g, snap_fat_g, snap_carb_g,
                                snap_fiber_g, snap_sugar_g, snap_sodium_mg,
                                is_estimate, macros_user_edited, band_half_pct,
                                assumptions_json, sort_order, logged_at)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
        [
          mealId,
          Number.isFinite(foodId as number) ? foodId : null,
          row.origin === 'web_lookup' ? 'web' : row.sourceFoodId != null ? 'corpus' : 'estimate',
          row.sourceUrl ?? null,
          row.displayName,
          row.grams,
          row.gramPathway,
          row.origin,
          row.nutrientSnapshot.kcal,
          row.nutrientSnapshot.protein_g,
          row.nutrientSnapshot.fat_g,
          row.nutrientSnapshot.carbs_g,
          row.nutrientSnapshot.fiber_g ?? null,
          row.nutrientSnapshot.sugar_g ?? null,
          row.nutrientSnapshot.sodium_mg ?? null,
          row.isEstimate ? 1 : 0,
          row.macrosUserEdited ? 1 : 0,
          row.bandHalfPct,
          JSON.stringify(row.assumptions ?? []),
          sort++,
          now,
        ],
      )
    }

    if (meta) {
      await tx.run(
        `INSERT INTO scan_cost_ledger (meal_id, provider, model, input_tokens, output_tokens,
                                       cost_usd, local_month, created_at)
         VALUES (?,?,?,?,?,?,?,?)`,
        // The month the money was spent, not the day the meal went to.
        [mealId, meta.provider, meta.model, meta.inputTokens, meta.outputTokens, meta.costUsd, localDate(madeAt).slice(0, 7), madeAt],
      )
    }

    return mealId
  })
  setLogSlot(null)
  emitLogChanged('meal')
  return mealId
}

// ---------------------------------------------------------------------------
// Weight
// ---------------------------------------------------------------------------

export async function logWeight(kg: number, now: number): Promise<void> {
  const h = await db()
  await h.run(
    'INSERT OR REPLACE INTO weight_entries (local_date, weight_kg, logged_at) VALUES (?,?,?)',
    [localDate(now), kg, now],
  )
  emitLogChanged('weight')
}

/** Latest logged weight. 80 kg only when nothing has ever been logged — onboarding always records one. */
export async function latestWeightKg(): Promise<number> {
  const points = await weightHistory()
  return points[points.length - 1]?.weightKg ?? 80
}

// ---------------------------------------------------------------------------
// Exercise
// ---------------------------------------------------------------------------

/**
 * A typed-in workout. provenance 'manual' keeps it distinct from Apple Health
 * imports so the HealthKit reader can never double-count it.
 */
export async function logExercise(name: string, kcal: number, now = Date.now()): Promise<void> {
  const h = await db()
  await h.run(
    `INSERT INTO exercise_entries (local_date, name, kcal, provenance, external_id, logged_at)
     VALUES (?,?,?,'manual',NULL,?)`,
    [localDate(now), name, kcal, now],
  )
  emitLogChanged('exercise')
}

export type { DayExercise }

export type { ExerciseSnapshot }

/** Returns the removed row so the caller can offer Undo (`restoreExercise`). */
export async function deleteExercise(id: number): Promise<ExerciseSnapshot | null> {
  const removed = await deleteExerciseCore(await db(), id)
  emitLogChanged('exercise')
  return removed
}

export async function restoreExercise(row: ExerciseSnapshot): Promise<void> {
  await restoreExerciseCore(await db(), row)
  emitLogChanged('exercise')
}

export type { WorkoutLog }

/** The Workouts tab: the latest workouts across days, and the count for each of the seven days ending `today`. */
export async function workoutLog(today = localDate(Date.now())): Promise<WorkoutLog> {
  return workoutLogCore(await db(), today)
}

// ---------------------------------------------------------------------------
// Preferences
// ---------------------------------------------------------------------------

export type { Preferences }

export async function loadPreferences(): Promise<Preferences> {
  return loadPreferencesCore(await db())
}

export async function setPreference<K extends keyof Preferences>(key: K, value: Preferences[K]): Promise<void> {
  await setPreferenceCore(await db(), key, value)
  emitLogChanged('preference')
}

export async function weightHistory(): Promise<WeightPoint[]> {
  const h = await db()
  const rows = await h.all<{ local_date: string; weight_kg: number }>(
    'SELECT local_date, weight_kg FROM weight_entries ORDER BY local_date ASC',
  )
  return rows.map((r) => ({
    day: Math.floor(Date.parse(`${r.local_date}T00:00:00Z`) / 86_400_000),
    weightKg: r.weight_kg,
  }))
}

// ---------------------------------------------------------------------------
// The adaptive loop
// ---------------------------------------------------------------------------

export type { AdaptiveOutcome }

/** See adaptive-core.ts: learns expenditure daily, keeps the plan's offset, changes the target weekly at most. */
export async function runAdaptive(now: number): Promise<AdaptiveOutcome> {
  const outcome = await runAdaptiveCore(await db(), now)
  // Only the run that wrote the new target: the same outcome read back later the same day changed nothing.
  if (outcome.surfaced && !outcome.repeated) emitLogChanged('goal')
  return outcome
}

// ---------------------------------------------------------------------------
// Saved meals
// ---------------------------------------------------------------------------

export async function saveMealTemplate(
  name: string,
  ingredients: IngredientRow[],
  now = Date.now(),
): Promise<number> {
  const h = await db()
  const id = await saveMealTemplateCore(h, name, ingredients, now)
  // 'habit': Next Up and the lists refresh; Health sync and reminders ignore it.
  emitLogChanged('habit')
  return id
}

/**
 * Meals logged from a saved meal this session, meal id to saved meal id, so the
 * Undo (`deleteMeal`) takes the use back too.
 * shortcut: in memory, so a delete after an app restart leaves the count raised; persist a link if counts must be exact.
 */
const savedMealLogs = new Map<number, number>()

/** Throws SavedMealNotFoundError (nothing written) when the saved meal was deleted. */
export async function logSavedMeal(savedMealId: number, now = logNow(), slot = logSlot()): Promise<number> {
  const h = await db()
  const mealId = await logSavedMealCore(h, savedMealId, now, slot)
  setLogSlot(null)
  savedMealLogs.set(mealId, savedMealId)
  emitLogChanged('meal')
  return mealId
}

export async function deleteSavedMeal(savedMealId: number): Promise<void> {
  const h = await db()
  await deleteSavedMealCore(h, savedMealId)
  emitLogChanged('habit')
}

/** Undo for `deleteSavedMeal`. */
export async function restoreSavedMeal(meal: SavedMealRecord): Promise<void> {
  await restoreSavedMealCore(await db(), meal)
  emitLogChanged('habit')
}

export async function listSavedMeals(): Promise<SavedMealRecord[]> {
  const h = await db()
  return listSavedMealsCore(h)
}

export interface MealSummary {
  id: number
  loggedAt: number
  localDate: string
  mealSlot: string | null
  photoUri: string | null
  analysisStatus: string
  engineId: string | null
  calories: number
  protein_g: number
  itemCount: number
  /** The meal's title by the shared rule (most calories, then "+N"), to tell two meals in the same slot apart. Null for a meal with no items yet. */
  title: string | null
}

export async function recentMealsForDay(date: string): Promise<MealSummary[]> {
  const h = await db()
  const rows = await h.all<{
    id: number
    logged_at: number
    local_date: string
    meal_slot: string | null
    photo_uri: string | null
    analysis_status: string
    engine_id: string | null
    kcal: number | null
    protein: number | null
    item_count: number
  }>(
    `SELECT
       m.id,
       m.logged_at,
       m.local_date,
       m.meal_slot,
       m.photo_uri,
       m.analysis_status,
       m.engine_id,
       SUM(li.snap_energy_kcal * li.grams / 100.0 * m.portion_eaten_fraction) AS kcal,
       SUM(li.snap_protein_g * li.grams / 100.0 * m.portion_eaten_fraction) AS protein,
       COUNT(li.id) AS item_count
     FROM meals m
     LEFT JOIN log_items li ON li.meal_id = m.id
     WHERE m.local_date = ?
     GROUP BY m.id
     ORDER BY m.logged_at DESC`,
    [date],
  )
  const titles = await mealTitlesForDayCore(h, date)

  return rows.map((r) => ({
    id: r.id,
    loggedAt: r.logged_at,
    localDate: r.local_date,
    mealSlot: r.meal_slot,
    photoUri: r.photo_uri,
    analysisStatus: r.analysis_status,
    engineId: r.engine_id,
    calories: Math.round(r.kcal ?? 0),
    protein_g: Math.round(r.protein ?? 0),
    itemCount: r.item_count,
    title: titles.get(r.id) ?? null,
  }))
}

// ---------------------------------------------------------------------------
// Fixing and repeating logged meals (SQL in meals-core.ts)
// ---------------------------------------------------------------------------

export type { MealDetail, MealItem, MealSnapshot, QuickAddInput, RecentMeal, SameAsYesterday }

export async function getMeal(mealId: number): Promise<MealDetail | null> {
  return getMealCore(await db(), mealId)
}

export async function setItemGrams(itemId: number, grams: number): Promise<ItemGrams | null> {
  const prior = await setItemGramsCore(await db(), itemId, grams)
  emitLogChanged('meal')
  return prior
}

/** Undo of setItemGrams: the grams and the estimate flag it replaced. */
export async function restoreItemGrams(itemId: number, prior: ItemGrams | null): Promise<void> {
  await restoreItemGramsCore(await db(), itemId, prior)
  emitLogChanged('meal')
}

export async function setMealSlot(mealId: number, slot: string): Promise<void> {
  await setMealSlotCore(await db(), mealId, slot)
  emitLogChanged('meal')
}

/** Returns what was removed; pass it to `restoreMeal` to undo. */
export async function deleteMeal(mealId: number): Promise<MealSnapshot> {
  const h = await db()
  const snapshot = await deleteMealCore(h, mealId)
  const savedMealId = savedMealLogs.get(mealId)
  if (savedMealId != null && snapshot.meal) {
    savedMealLogs.delete(mealId)
    await uncountSavedMealUseCore(h, savedMealId)
  }
  emitLogChanged('meal')
  return snapshot
}

/** Removing the last item deletes the meal (the snapshot then carries the meal row too). */
export async function removeMealItem(itemId: number): Promise<MealSnapshot> {
  const snapshot = await removeItemCore(await db(), itemId)
  emitLogChanged('meal')
  return snapshot
}

export async function restoreMeal(snapshot: MealSnapshot): Promise<void> {
  await restoreMealCore(await db(), snapshot)
  emitLogChanged('meal')
}

export async function logMealAgain(mealId: number, now = logNow(), slot = logSlot()): Promise<number> {
  const id = await logAgainCore(await db(), mealId, now, slot)
  setLogSlot(null)
  emitLogChanged('meal')
  return id
}

export async function quickAdd(input: QuickAddInput, now = logNow(), slot = logSlot()): Promise<number> {
  const id = await quickAddCore(await db(), input, now, slot)
  setLogSlot(null)
  emitLogChanged('meal')
  return id
}

export async function recentMeals(today: string): Promise<RecentMeal[]> {
  return recentMealsCore(await db(), today)
}

export async function sameAsYesterday(now = Date.now()): Promise<SameAsYesterday | null> {
  return sameAsYesterdayCore(await db(), localDate(now), new Date(now).getHours())
}

/** "Save as meal" for something already logged: the same template a reviewed scan saves. */
export async function saveLoggedMealAsTemplate(mealId: number, name: string, now = Date.now()): Promise<number> {
  const h = await db()
  const id = await saveMealTemplateCore(h, name, await mealIngredientsCore(h, mealId), now)
  // As saveMealTemplate: the saved-meal lists refresh on the signal, not on focus.
  emitLogChanged('habit')
  return id
}
