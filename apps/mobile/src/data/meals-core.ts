import type { GramPathway, IngredientOrigin, IngredientRow } from '@nutai/core-schema'
import type { DbAdapter, SqlValue } from '@nutai/db-adapter'
import { mealTitle } from '@nutai/totals'
import { gPerMlFromJson, parseAmount } from '../scan/amount-core'
import { localDate, stampSlot } from './date-utils'
import { addDays } from './today-core'

/**
 * Fixing and repeating a logged meal: read it, edit grams, remove an item,
 * delete with an exact-row undo, log it again, quick add, and "recent meals".
 *
 * ZERO React Native imports — same split as today-core.ts, tested under Node.
 * Nothing here stores a total: every number is derived from log_items
 * (per-100 g snapshot × grams) on each read.
 */

const LOGGED = `('complete','manual')`

type Row = Record<string, SqlValue>

/** The exact rows a delete removed, so Undo can put them back unchanged (same ids). */
export interface MealSnapshot {
  /** Null when only items were removed and the meal itself stayed. */
  meal: Row | null
  items: Row[]
}

export interface MealItem {
  id: number
  name: string
  grams: number
  /** 'corpus' (food database), 'web' (published label), or 'estimate'. */
  source: string
  portionSource: string
  isEstimate: boolean
  /** As eaten: snapshot × grams × the meal's portion-eaten fraction. */
  kcal: number
  protein_g: number
  carbs_g: number
  fat_g: number
  /** As eaten, like kcal. Null when the item's food does not list it. */
  fiber_g?: number | null
  sugar_g?: number | null
  sodium_mg?: number | null
  /** Grams per ml when the row is a drink shown in ml; null for grams. */
  gPerMl: number | null
}

export interface MealDetail {
  id: number
  loggedAt: number
  localDate: string
  mealSlot: string | null
  engineId: string | null
  photoUri: string | null
  /** How much of the plate was eaten (1 = all). The items' kcal and macros are already scaled by it; their grams are not. */
  portionEatenFraction: number
  items: MealItem[]
  kcal: number
  protein_g: number
  carbs_g: number
  fat_g: number
}

interface ItemRow {
  id: number
  meal_id: number
  display_name: string
  grams: number
  matched_food_source: string
  portion_source: string
  is_estimate: number
  kcal: number | null
  p: number | null
  c: number | null
  f: number | null
  fib: number | null
  sug: number | null
  na: number | null
  assumptions_json: string | null
}

const itemSelect = (extra = '') => `
  SELECT ${extra} li.id, li.meal_id, li.display_name, li.grams, li.matched_food_source, li.portion_source, li.is_estimate, li.assumptions_json,
         li.snap_energy_kcal * li.grams / 100.0 * m.portion_eaten_fraction AS kcal,
         li.snap_protein_g   * li.grams / 100.0 * m.portion_eaten_fraction AS p,
         li.snap_carb_g      * li.grams / 100.0 * m.portion_eaten_fraction AS c,
         li.snap_fat_g       * li.grams / 100.0 * m.portion_eaten_fraction AS f,
         li.snap_fiber_g     * li.grams / 100.0 * m.portion_eaten_fraction AS fib,
         li.snap_sugar_g     * li.grams / 100.0 * m.portion_eaten_fraction AS sug,
         li.snap_sodium_mg   * li.grams / 100.0 * m.portion_eaten_fraction AS na
  FROM log_items li JOIN meals m ON m.id = li.meal_id`

function toItem(r: ItemRow): MealItem {
  return {
    id: r.id,
    name: r.display_name,
    grams: r.grams,
    source: r.matched_food_source,
    portionSource: r.portion_source,
    isEstimate: r.is_estimate === 1,
    kcal: r.kcal ?? 0,
    protein_g: r.p ?? 0,
    carbs_g: r.c ?? 0,
    fat_g: r.f ?? 0,
    fiber_g: r.fib,
    sugar_g: r.sug,
    sodium_mg: r.na,
    gPerMl: gPerMlFromJson(r.assumptions_json),
  }
}

/**
 * "Also in this meal": fibre, sugar and sodium summed like calories. `partial`
 * is true when some item does not list that nutrient, so the sum is a lower bound.
 */
export function mealExtras(items: MealItem[]): Record<'fiber_g' | 'sugar_g' | 'sodium_mg', { value: number; partial: boolean; listed: boolean }> {
  const one = (key: 'fiber_g' | 'sugar_g' | 'sodium_mg') => ({
    value: items.reduce((a, i) => a + (i[key] ?? 0), 0),
    partial: items.some((i) => i[key] == null),
    listed: items.some((i) => i[key] != null),
  })
  return { fiber_g: one('fiber_g'), sugar_g: one('sugar_g'), sodium_mg: one('sodium_mg') }
}

/** How an "Also in this meal" value reads: "Not listed" when no item lists it, a trailing "+" when only some do. */
export function extraText(x: { value: number; partial: boolean; listed: boolean }, unit: string, fmt: (n: number) => string): string {
  if (!x.listed) return 'Not listed'
  return `${fmt(x.value)}${x.partial ? '+' : ''} ${unit}`
}

/** Why a meal's amounts read as they do: the line under its title when only part of the plate was eaten, else null. */
export function portionNote(fraction: number): string | null {
  const pct = Math.round(fraction * 100)
  if (!(pct < 100)) return null
  const part = fraction === 0.5 ? 'half' : `${pct}%`
  return `You ate ${part} of this meal. Amounts show the whole plate; the totals count your part.`
}

/** Why Log is off on Quick Add, shown as soon as anything is typed (calories are required even when protein came first). */
export function quickAddNote(typed: ReadonlyArray<string>, problem: string | null): string | null {
  return problem && typed.some((t) => t.trim() !== '') ? problem : null
}

const sum = (items: MealItem[], key: 'kcal' | 'protein_g' | 'carbs_g' | 'fat_g') => items.reduce((a, i) => a + i[key], 0)

/** A logged meal with its items. Null for an unknown id or a scan that is still a draft. */
export async function getMealCore(h: DbAdapter, mealId: number): Promise<MealDetail | null> {
  const meal = await h.get<{
    id: number
    logged_at: number
    local_date: string
    meal_slot: string | null
    engine_id: string | null
    photo_uri: string | null
    portion_eaten_fraction: number
  }>(`SELECT id, logged_at, local_date, meal_slot, engine_id, photo_uri, portion_eaten_fraction FROM meals WHERE id = ? AND analysis_status IN ${LOGGED}`, [mealId])
  if (!meal) return null
  const rows = await h.all<ItemRow>(`${itemSelect()} WHERE li.meal_id = ? ORDER BY li.sort_order, li.id`, [mealId])
  const items = rows.map(toItem)
  return {
    id: meal.id,
    loggedAt: meal.logged_at,
    localDate: meal.local_date,
    mealSlot: meal.meal_slot,
    engineId: meal.engine_id,
    photoUri: meal.photo_uri,
    portionEatenFraction: meal.portion_eaten_fraction,
    items,
    kcal: sum(items, 'kcal'),
    protein_g: sum(items, 'protein_g'),
    carbs_g: sum(items, 'carbs_g'),
    fat_g: sum(items, 'fat_g'),
  }
}

/**
 * What a typed grams value asks for: the grams to write, or null when there is
 * nothing to write (empty, zero, not a number, or the value already logged, to
 * the 0.1 g the field shows). One rule for the live preview and the commit.
 */
export function gramsEdit(text: string, logged: number): number | null {
  const grams = parseAmount(text)
  if (grams == null) return null
  return Math.round(grams * 10) === Math.round(logged * 10) ? null : grams
}

/**
 * Whether a finished grams edit is written, and as what. Null means write nothing:
 *   - the sheet is closing: a field that loses focus then was abandoned, not finished;
 *   - the draft is empty, zero, or not a number;
 *   - the draft is the value already there. `lastCommitted` is what this screen
 *     last wrote for the item and stands in for `logged` until a re-read shows
 *     it, so the same draft arriving twice (the field's own commit and an action
 *     that commits drafts first) is written once.
 */
export function gramsToCommit(input: { text: string; logged: number; closing: boolean; lastCommitted?: number | null }): number | null {
  if (input.closing) return null
  return gramsEdit(input.text, input.lastCommitted ?? input.logged)
}

/** The meal as it would read with `drafts` (item id to grams) written. A preview: nothing is stored. */
export function previewMeal(meal: MealDetail, drafts: Readonly<Record<number, number>>): MealDetail {
  const items = meal.items.map((i) => {
    const grams = drafts[i.id]
    if (grams == null || i.grams <= 0) return i
    const k = grams / i.grams
    const x = (v: number | null | undefined) => (v == null ? v : v * k)
    return {
      ...i,
      grams,
      kcal: i.kcal * k,
      protein_g: i.protein_g * k,
      carbs_g: i.carbs_g * k,
      fat_g: i.fat_g * k,
      fiber_g: x(i.fiber_g),
      sugar_g: x(i.sugar_g),
      sodium_mg: x(i.sodium_mg),
    }
  })
  return {
    ...meal,
    items,
    kcal: sum(items, 'kcal'),
    protein_g: sum(items, 'protein_g'),
    carbs_g: sum(items, 'carbs_g'),
    fat_g: sum(items, 'fat_g'),
  }
}

/** What a grams edit overwrote, so Undo can put the estimate flag back too. */
export interface ItemGrams {
  grams: number
  gram_pathway: string
}

/** The one quantity a user edits. Totals follow because they are derived from it. Returns what it replaced. */
export async function setItemGramsCore(h: DbAdapter, itemId: number, grams: number): Promise<ItemGrams | null> {
  if (!Number.isFinite(grams) || grams <= 0) throw new Error('Grams must be a positive number')
  const prior = await h.get<ItemGrams>('SELECT grams, gram_pathway FROM log_items WHERE id = ?', [itemId])
  await h.run(`UPDATE log_items SET grams = ?, gram_pathway = 'user_edited' WHERE id = ?`, [grams, itemId])
  return prior ?? null
}

/** Undo for setItemGramsCore: exactly the columns it stamped. */
export async function restoreItemGramsCore(h: DbAdapter, itemId: number, prior: ItemGrams | null): Promise<void> {
  if (!prior) return
  await h.run('UPDATE log_items SET grams = ?, gram_pathway = ? WHERE id = ?', [prior.grams, prior.gram_pathway, itemId])
}

export async function setMealSlotCore(h: DbAdapter, mealId: number, slot: string): Promise<void> {
  await h.run('UPDATE meals SET meal_slot = ?, slot_chosen = 1 WHERE id = ?', [slot, mealId])
}

/** Column names come from the database's own rows, never from user input. */
async function insertRow(tx: DbAdapter, table: 'meals' | 'log_items', row: Row): Promise<number> {
  const cols = Object.keys(row)
  const res = await tx.run(
    `INSERT INTO ${table} (${cols.join(',')}) VALUES (${cols.map(() => '?').join(',')})`,
    cols.map((c) => row[c] ?? null),
  )
  return Number(res.lastInsertRowId)
}

/** Runs inside the caller's transaction (the adapter does not nest them). */
async function deleteMealIn(tx: DbAdapter, mealId: number): Promise<MealSnapshot> {
  const meal = await tx.get<Row>('SELECT * FROM meals WHERE id = ?', [mealId])
  const items = await tx.all<Row>('SELECT * FROM log_items WHERE meal_id = ? ORDER BY id', [mealId])
  // Items first, so this never depends on the foreign-key pragma being on.
  await tx.run('DELETE FROM log_items WHERE meal_id = ?', [mealId])
  await tx.run('DELETE FROM meals WHERE id = ?', [mealId])
  return { meal, items }
}

/** Delete a meal and hand back exactly what was removed. The scan cost ledger stays: that money was spent. */
export async function deleteMealCore(h: DbAdapter, mealId: number): Promise<MealSnapshot> {
  return h.transaction((tx) => deleteMealIn(tx, mealId))
}

/** Remove one item. Removing the last one deletes the meal: an empty meal is not a meal. */
export async function removeItemCore(h: DbAdapter, itemId: number): Promise<MealSnapshot> {
  return h.transaction(async (tx) => {
    const item = await tx.get<Row>('SELECT * FROM log_items WHERE id = ?', [itemId])
    if (!item) return { meal: null, items: [] }
    const mealId = Number(item.meal_id)
    const others = await tx.get<{ c: number }>('SELECT COUNT(*) c FROM log_items WHERE meal_id = ? AND id != ?', [mealId, itemId])
    if ((others?.c ?? 0) === 0) return deleteMealIn(tx, mealId)
    await tx.run('DELETE FROM log_items WHERE id = ?', [itemId])
    return { meal: null, items: [item] }
  })
}

/**
 * Undo for deleteMealCore / removeItemCore: the same rows, the same ids.
 * SQLite can hand a freed id to a row logged in the meantime; then the restored
 * row takes a new id rather than failing and losing the meal.
 */
export async function restoreMealCore(h: DbAdapter, snapshot: MealSnapshot): Promise<void> {
  const reinsert = async (tx: DbAdapter, table: 'meals' | 'log_items', row: Row) => {
    const taken = await tx.get(`SELECT 1 AS x FROM ${table} WHERE id = ?`, [row.id ?? null])
    const { id: _id, ...rest } = row
    return insertRow(tx, table, taken ? rest : row)
  }
  await h.transaction(async (tx) => {
    const mealId = snapshot.meal ? await reinsert(tx, 'meals', snapshot.meal) : null
    for (const item of snapshot.items) await reinsert(tx, 'log_items', mealId == null ? item : { ...item, meal_id: mealId })
  })
}

/** Copy a logged meal to `now`: same items, grams and snapshots, a new timestamp. Returns the new meal id. */
export async function logAgainCore(h: DbAdapter, mealId: number, now: number, slot: string | null = null): Promise<number> {
  return h.transaction(async (tx) => {
    const src = await tx.get<{ portion_eaten_fraction: number; engine_id: string | null }>(
      `SELECT portion_eaten_fraction, engine_id FROM meals WHERE id = ? AND analysis_status IN ${LOGGED}`,
      [mealId],
    )
    if (!src) throw new Error(`Meal ${mealId} not found`)
    const newId = await insertRow(tx, 'meals', {
      logged_at: now,
      local_date: localDate(now),
      ...stampSlot(now, slot),
      portion_eaten_fraction: src.portion_eaten_fraction,
      analysis_status: 'complete',
      engine_id: src.engine_id,
      clamp_flags_json: '[]',
      created_at: Date.now(), // when the row is made; `now` can be a past day viewed on Summary
    })
    const items = await tx.all<Row>('SELECT * FROM log_items WHERE meal_id = ? ORDER BY sort_order, id', [mealId])
    for (const { id: _id, ...rest } of items) {
      await insertRow(tx, 'log_items', { ...rest, meal_id: newId, logged_at: now })
    }
    return newId
  })
}

/**
 * A logged meal as the ingredient rows a saved-meal template stores, so "Save
 * as meal" reuses saveMealTemplateCore. Grams carry the portion-eaten fraction,
 * because a relogged template is always logged whole.
 */
export async function mealIngredientsCore(h: DbAdapter, mealId: number): Promise<IngredientRow[]> {
  const rows = await h.all<{
    id: number
    matched_food_id: number | null
    matched_food_source: string
    raw_model_label: string | null
    display_name: string
    grams: number
    gram_pathway: string
    portion_source: string
    snap_energy_kcal: number | null
    snap_protein_g: number | null
    snap_fat_g: number | null
    snap_carb_g: number | null
    snap_fiber_g: number | null
    snap_sugar_g: number | null
    snap_sodium_mg: number | null
    is_estimate: number
    macros_user_edited: number
    band_half_pct: number | null
    assumptions_json: string | null
    fraction: number
  }>(
    `SELECT li.*, m.portion_eaten_fraction AS fraction FROM log_items li JOIN meals m ON m.id = li.meal_id
     WHERE li.meal_id = ? ORDER BY li.sort_order, li.id`,
    [mealId],
  )
  return rows.map((r) => ({
    id: `li-${r.id}`,
    displayName: r.display_name,
    sourceFoodId: r.matched_food_id == null ? null : String(r.matched_food_id),
    grams: r.grams * r.fraction,
    nutrientSnapshot: {
      kcal: r.snap_energy_kcal ?? 0,
      protein_g: r.snap_protein_g ?? 0,
      fat_g: r.snap_fat_g ?? 0,
      carbs_g: r.snap_carb_g ?? 0,
      fiber_g: r.snap_fiber_g,
      sugar_g: r.snap_sugar_g,
      sodium_mg: r.snap_sodium_mg,
    },
    origin: r.portion_source as IngredientOrigin,
    sourceUrl: r.matched_food_source === 'web' ? r.raw_model_label : null,
    gramPathway: r.gram_pathway as GramPathway,
    bandHalfPct: r.band_half_pct ?? 0,
    isEstimate: r.is_estimate === 1,
    assumptions: JSON.parse(r.assumptions_json ?? '[]') as IngredientRow['assumptions'],
    macrosUserEdited: r.macros_user_edited === 1,
  }))
}

/** `meals.engine_id` of a quick add: the meal screen shows these as the user's own numbers. */
export const QUICK_ADD_ENGINE = 'quick-add'

export interface QuickAddInput {
  name?: string
  kcal: number
  protein_g?: number | null
  carbs_g?: number | null
  fat_g?: number | null
}

/** Why a quick add cannot be logged, or null when it can. One rule for the screen and the write. */
export function quickAddProblem(input: QuickAddInput): string | null {
  if (!Number.isFinite(input.kcal) || input.kcal <= 0) return 'Enter the calories.'
  if (input.kcal > 10_000) return 'That is more than 10,000 kcal. Check the number.'
  for (const g of [input.protein_g, input.carbs_g, input.fat_g]) {
    if (g != null && (!Number.isFinite(g) || g < 0 || g > 2_000)) return 'Macros must be between 0 and 2,000 g.'
  }
  return null
}

/**
 * Calories (and optionally macros) the user typed, with no food behind them.
 *
 * Stored like every other row: one item of 100 g whose per-100 g snapshot IS
 * the typed numbers, flagged as the user's own estimate. A macro left blank is
 * stored as NULL (not reported), never as a made-up 0.
 */
export async function quickAddCore(h: DbAdapter, input: QuickAddInput, now: number, slot: string | null = null): Promise<number> {
  const problem = quickAddProblem(input)
  if (problem) throw new Error(problem)
  return h.transaction(async (tx) => {
    const mealId = await insertRow(tx, 'meals', {
      logged_at: now,
      local_date: localDate(now),
      ...stampSlot(now, slot),
      portion_eaten_fraction: 1,
      analysis_status: 'complete',
      engine_id: QUICK_ADD_ENGINE,
      clamp_flags_json: '[]',
      created_at: Date.now(), // when the row is made; `now` can be a past day viewed on Summary
    })
    await insertRow(tx, 'log_items', {
      meal_id: mealId,
      matched_food_source: 'estimate',
      display_name: input.name?.trim() || 'Quick Add',
      grams: 100,
      gram_pathway: 'user_edited',
      portion_source: 'manual_custom',
      snap_energy_kcal: input.kcal,
      snap_protein_g: input.protein_g ?? null,
      snap_carb_g: input.carbs_g ?? null,
      snap_fat_g: input.fat_g ?? null,
      is_estimate: 1,
      macros_user_edited: 1,
      sort_order: 0,
      logged_at: now,
    })
    return mealId
  })
}

export interface RecentMeal {
  /** The newest meal with these exact items; "Log again" copies this one. */
  mealId: number
  title: string
  kcal: number
  protein_g: number
  itemCount: number
  fromYesterday: boolean
  /** How many times these exact items were logged in the window. */
  count: number
}

/**
 * Meals worth offering as one-tap "Log again": what was eaten in the last
 * `days` days, grouped by identical items, minus anything already logged today.
 * Yesterday's meals come first, then the most frequent, then the most recent.
 */
export async function recentMealsCore(h: DbAdapter, today: string, limit = 8, days = 14): Promise<RecentMeal[]> {
  const rows = await h.all<ItemRow & { local_date: string; logged_at: number }>(
    `${itemSelect('m.local_date, m.logged_at,')}
     WHERE m.local_date BETWEEN ? AND ? AND m.analysis_status IN ${LOGGED}
     ORDER BY m.logged_at DESC, li.sort_order, li.id`,
    [addDays(today, -days), today],
  )

  const meals = new Map<number, { date: string; items: MealItem[] }>()
  for (const r of rows) {
    const meal = meals.get(r.meal_id) ?? { date: r.local_date, items: [] }
    meal.items.push(toItem(r))
    meals.set(r.meal_id, meal)
  }

  const yesterday = addDays(today, -1)
  const groups = new Map<string, RecentMeal & { today: boolean }>()
  // Newest first (Map keeps insertion order), so the first meal seen for a signature is its representative.
  for (const [mealId, meal] of meals) {
    const signature = meal.items.map((i) => `${i.name}\u001f${Math.round(i.grams)}`).sort().join('\u001e')
    const group = groups.get(signature)
    if (group) {
      group.count++
      group.fromYesterday ||= meal.date === yesterday
      continue
    }
    groups.set(signature, {
      mealId,
      title: mealTitle(meal.items.map((i) => ({ name: i.name, kcal: i.kcal }))),
      kcal: sum(meal.items, 'kcal'),
      protein_g: sum(meal.items, 'protein_g'),
      itemCount: meal.items.length,
      fromYesterday: meal.date === yesterday,
      count: 1,
      today: meal.date === today,
    })
  }

  return [...groups.values()]
    .filter((g) => !g.today)
    .sort((a, b) => Number(b.fromYesterday) - Number(a.fromYesterday) || b.count - a.count)
    .slice(0, limit)
    .map(({ today: _today, ...g }) => g)
}

export interface SameAsYesterday {
  mealId: number
  title: string
  kcal: number
  protein_g: number
  itemCount: number
}

type DayPart = 'breakfast' | 'lunch' | 'dinner'

/** breakfast before 11, lunch 11 to 15, dinner from 17; null in the 15 to 17 gap and for anything else. */
function dayPartForHour(hour: number): DayPart | null {
  if (hour < 11) return 'breakfast'
  if (hour < 15) return 'lunch'
  if (hour >= 17) return 'dinner'
  return null
}

const partOf = (slot: string | null, loggedAt: number): DayPart | null =>
  slot === 'breakfast' || slot === 'lunch' || slot === 'dinner' ? slot : slot ? null : dayPartForHour(new Date(loggedAt).getHours())

/**
 * "Same as yesterday": yesterday's latest logged meal for the part of the day
 * `hour` falls in, offered only while today has nothing logged in that part.
 */
export async function sameAsYesterdayCore(h: DbAdapter, today: string, hour: number): Promise<SameAsYesterday | null> {
  const part = dayPartForHour(hour)
  if (!part) return null
  const rows = await h.all<ItemRow & { local_date: string; logged_at: number; meal_slot: string | null }>(
    `${itemSelect('m.local_date, m.logged_at, m.meal_slot,')}
     WHERE m.local_date BETWEEN ? AND ? AND m.analysis_status IN ${LOGGED}
     ORDER BY m.logged_at DESC, li.sort_order, li.id`,
    [addDays(today, -1), today],
  )
  const inPart = rows.filter((r) => partOf(r.meal_slot, r.logged_at) === part)
  if (inPart.some((r) => r.local_date === today)) return null
  const mealId = inPart[0]?.meal_id
  if (mealId == null) return null
  const items = inPart.filter((r) => r.meal_id === mealId).map(toItem)
  return {
    mealId,
    title: mealTitle(items.map((i) => ({ name: i.name, kcal: i.kcal }))),
    kcal: sum(items, 'kcal'),
    protein_g: sum(items, 'protein_g'),
    itemCount: items.length,
  }
}

/** The one title (see mealTitle) of every logged-or-draft meal on a day, by meal id. A meal with no items is absent. */
export async function mealTitlesForDayCore(h: DbAdapter, date: string): Promise<Map<number, string>> {
  const rows = await h.all<ItemRow>(`${itemSelect()} WHERE m.local_date = ? ORDER BY li.meal_id, li.sort_order, li.id`, [date])
  const byMeal = new Map<number, MealItem[]>()
  for (const r of rows) byMeal.set(r.meal_id, [...(byMeal.get(r.meal_id) ?? []), toItem(r)])
  return new Map([...byMeal].map(([id, items]) => [id, mealTitle(items.map((i) => ({ name: i.name, kcal: i.kcal })))]))
}
