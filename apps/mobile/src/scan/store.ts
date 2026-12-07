import { COOKING_FAT, PROVISIONAL_MATCH, type Band } from '@nutai/confidence'
import type { IngredientRow, LoggedMeal, WebLookupOption, WebLookupResult } from '@nutai/core-schema'
import type { ProviderId } from '@nutai/prompt'
import type { ScanQuestion, ScanResult } from '@nutai/pipeline'
import { OIL_TBSP_G, oilRow, recomputeAfterEdit } from '@nutai/pipeline'
import { useSyncExternalStore } from 'react'
import type { ScanFailureKind } from '../inference/pathA/client'
import { AMOUNT_MAX, gPerMlOf, shownAmount } from './amount-core'
import { fitsOneItem, rowWithWebOption, type LookupOutcome, type PackAmount } from './lookup-core'
import { withLabelRow, type LabelNote, type PrintedFacts } from './panel-core'

/**
 * The in-flight scan.
 *
 * Deliberately a tiny external store rather than a state library: this holds one
 * meal at a time and every mutation is the same operation — edit the rows, then
 * recompute. Adding a dependency for that would be more machinery than the
 * problem has.
 *
 * THE INVARIANT THIS FILE EXISTS TO PROTECT: every mutation below runs
 * `recomputeAfterEdit` locally and synchronously. No network call, no database
 * read, no model call. That is what makes correction free, instant, offline, and
 * identical on both inference paths — and it is only possible because every row
 * already carries its own per-100 g snapshot.
 *
 * BANDS FOLLOW THE ROW. Each mutation records what the user confirmed ON the
 * row (a typed weight, a chosen food, an answered oil question) and the
 * recompute derives every band from the rows, keyed by row id. Nothing is
 * matched by position, so removing a row cannot hand its band to a neighbour.
 */

/** What the scan cost and where it ran — carried to the ledger at log time. */
export interface ScanMeta {
  provider: ProviderId
  model: string
  inputTokens: number
  outputTokens: number
  costUsd: number
  promptVersion: string
}

/** Per-row web-search refinement state, keyed by ingredient row id. */
export type WebLookupState =
  | { status: 'running' }
  /** otherFailed: the code of an Other search that failed; the options already found stay. */
  | { status: 'done'; result: WebLookupResult; appliedIndex?: number | null; otherFailed?: string }
  /** code: the failure's code or kind when the call failed; none when it ran and found nothing usable. */
  | { status: 'failed'; code?: string }

/** 'text': a meal the user described in words. No photo, so no draft row and no photo fix. */
export type ScanMode = 'meal' | 'text'

export type ScanPhase =
  | { kind: 'idle' }
  | { kind: 'captured'; photoUri: string; mode?: ScanMode }
  | {
      kind: 'analyzing'
      photoUri: string
      /** Which stage, for honest progress copy — never a fake percentage. */
      stage: 'preparing' | 'identifying' | 'matching'
      mode?: ScanMode
    }
  | {
      kind: 'ready'
      photoUri: string | null
      result: ScanResult
      /** Live band per ingredient row id. */
      bands: Record<string, Band>
      meta: ScanMeta | null
      webLookups: Record<string, WebLookupState>
      mode?: ScanMode
      /** A Fix that failed: the meal and its edits are kept, and the screen says why. */
      fixFailure?: { code: string; message: string; detail?: string; via?: 'label' }
      /** What the photos printed about each row, by row id. */
      printed?: Record<string, PrintedFacts>
    }
  | {
      kind: 'failed'
      photoUri: string
      /** The failure's name, shown on screen ("MEAL-REPLY-SHAPE"). Required: no failure goes unnamed. */
      code: string
      /** The cause, for diagnosis: the fields that broke, the provider's words, or the error the phone raised. */
      detail?: string
      message: string
      canRetry: boolean
      failureKind?: ScanFailureKind | 'no-key'
      mode?: ScanMode
    }

let phase: ScanPhase = { kind: 'idle' }
const listeners = new Set<() => void>()

function emit() {
  for (const l of listeners) l()
}

function subscribe(l: () => void) {
  listeners.add(l)
  return () => listeners.delete(l)
}

export function useScan(): ScanPhase {
  return useSyncExternalStore(subscribe, () => phase, () => phase)
}

export function setPhase(next: ScanPhase) {
  phase = next
  emit()
}

/** Non-hook read for the orchestrator (Fix Result needs the current rows). */
export function getPhase(): ScanPhase {
  return phase
}

/** Every edit path funnels through here, so the invariant holds in exactly one place. */
function mutateMeal(fn: (meal: LoggedMeal) => LoggedMeal) {
  if (phase.kind !== 'ready') return
  const { meal, totals, mealBand, bands } = recomputeAfterEdit(fn(phase.result.meal), phase.result.items)
  // An edit after a failed Fix moves on: the Not Updated notice goes.
  const { fixFailure: _settled, ...ready } = phase
  phase = {
    ...ready,
    bands,
    result: { ...phase.result, meal, totals, mealBand },
  }
  emit()
}

/**
 * Typing a weight, tapping a portion chip, or tapping ×1 to say "that is
 * right" all land here. The weight stops being an estimate, so the row's band
 * drops its portion share.
 */
export function editGrams(rowId: string, grams: number) {
  if (phase.kind !== 'ready' || !Number.isFinite(grams) || grams < 0) return
  const row = phase.result.meal.ingredients.find((r) => r.id === rowId)
  // Bounded in the unit the field shows (ml for a drink), the same check the field and the meal screen make.
  if (!row || shownAmount(grams, gPerMlOf(row.assumptions)).value > AMOUNT_MAX) return
  mutateMeal((meal) => ({
    ...meal,
    ingredients: meal.ingredients.map((r) =>
      r.id === rowId ? { ...r, grams, gramPathway: 'user_edited' as const } : r,
    ),
  }))
}

export function removeRow(rowId: string) {
  // No special-casing "AI-added" versus "user-added" once a row is in the list.
  // There is no data-model difference between "the AI added rice and I removed
  // it" and "I removed rice because I didn't eat it".
  mutateMeal((meal) => ({
    ...meal,
    ingredients: meal.ingredients.filter((r) => r.id !== rowId),
  }))
}

export function addRow(row: IngredientRow) {
  mutateMeal((meal) => ({ ...meal, ingredients: [...meal.ingredients, row] }))
}

let addedSeq = 0

/**
 * Add an item the scan missed, picked from the bundled food database with the
 * amount the user set in the picker. Offline and free like every other edit.
 * Database numbers at a weight the user chose: nothing here is an estimate, so
 * the row has no range.
 */
export function addFood(food: {
  foodId: number
  displayName: string
  grams: number
  nutrientSnapshot: IngredientRow['nutrientSnapshot']
}) {
  addRow({
    id: `added-${++addedSeq}`,
    displayName: food.displayName,
    sourceFoodId: String(food.foodId),
    grams: food.grams,
    nutrientSnapshot: food.nutrientSnapshot,
    origin: 'db_search',
    gramPathway: 'user_edited',
    bandHalfPct: 0,
    isEstimate: false,
    assumptions: [],
  })
}

export function setPortionEaten(fraction: number) {
  mutateMeal((meal) => ({ ...meal, portionEatenFraction: Math.max(0, Math.min(1, fraction)) }))
}

/**
 * Answering a clarifying chip IS an add/remove/edit operation.
 *
 * "Yes there was oil" pushes an assumption-filler row; "no oil" removes it; "oat
 * milk instead of whole" swaps a row's snapshot. There is no separate code path
 * for questions — the chip UI is a friendly wrapper over the same three
 * primitives, which is what makes the two impossible to get out of sync.
 */
export function answerQuestion(q: ScanQuestion, value: string) {
  if (q.question.id === 'portion_eaten') {
    const f = Number(value)
    if (Number.isFinite(f)) setPortionEaten(f)
    return
  }
  if (q.question.id === 'cooking_oil') {
    if (phase.kind !== 'ready') return
    const rows = phase.result.meal.ingredients
    if (value !== 'none' && value !== 'little' && value !== 'lots') return
    // A frying cue put an oil row on the meal; without one, the matched food
    // already carries typical oil and only "A lot" adds the extra tablespoon.
    const fryId = q.rowId ? `${q.rowId}-oil` : rows.find((r) => r.origin === 'assumption_filler' && !r.id.endsWith('-oil-extra'))?.id
    const extraId = `${q.rowId}-oil-extra`
    const fry = rows.find((r) => r.id === fryId)
    // The fried amount as scanned, kept on the row so "A little" can restore it after "A lot".
    const scanned = fry?.assumptions.find((a) => a.type === 'oil_added')?.gramsEquiv ?? fry?.grams ?? 0
    const fryGrams = value === 'lots' ? Math.max(scanned, 2 * OIL_TBSP_G) : scanned
    const addExtra = !fry && value === 'lots' && q.rowId != null && !rows.some((r) => r.id === extraId)
    const confirm = (r: IngredientRow): IngredientRow => ({
      ...r,
      assumptions: [...r.assumptions.filter((a) => a.type !== COOKING_FAT), { type: COOKING_FAT, userConfirmed: true }],
    })
    mutateMeal((meal) => ({
      ...meal,
      ingredients: meal.ingredients.flatMap((r) => {
        if (r.id === fryId) {
          if (value === 'none') return []
          const assumptions = [...r.assumptions.filter((a) => a.type !== 'oil_added'), { type: 'oil_added', gramsEquiv: scanned, userConfirmed: true }]
          return [{ ...r, grams: fryGrams, assumptions }]
        }
        if (r.id === extraId) return value === 'lots' ? [r] : []
        if (r.id !== q.rowId) return [r]
        return addExtra ? [confirm(r), oilRow(extraId, OIL_TBSP_G, r.gramPathway)] : [confirm(r)]
      }),
    }))
    return
  }
  if (q.question.id === 'gram_disagreement') {
    const g = Number(value)
    if (q.rowId && Number.isFinite(g) && g > 0) editGrams(q.rowId, g)
    return
  }
  // Remaining answers swap a row's snapshot against a bundled filler food. That
  // lookup belongs to the resolver and is wired at the screen level.
}

/** Row ids repeat across scans (item-0), so a lookup lands only on the meal it started for. */
const isCurrentMeal = (mealId: string) => phase.kind === 'ready' && phase.result.meal.id === mealId

/**
 * The meal being saved, from the tap on Log It until the save settles. A web lookup or a
 * label read that finishes in that time changes nothing: what was on screen at the tap is
 * what is logged. Null again when the save fails, so the meal can be edited and retried.
 */
let saving: string | null = null
export function setSaving(mealId: string | null): void {
  saving = mealId
}

// Plain module state for the Support screen's diagnostics.
let lastOutcome: LookupOutcome = null
export function lastLookupOutcome(): LookupOutcome {
  return lastOutcome
}

/**
 * Lookups to put back after a failed Fix. One still running then had its
 * result dropped while the screen showed the spinner, so it never finishes:
 * it shows as failed rather than "Checking the web" forever.
 */
export function settledLookups(lookups: Record<string, WebLookupState>): Record<string, WebLookupState> {
  return Object.fromEntries(
    Object.entries(lookups).map(([rowId, state]) => [rowId, state.status === 'running' ? { status: 'failed', code: 'LOOKUP-INTERRUPTED' } : state]),
  )
}

export function setWebLookup(mealId: string, rowId: string, state: WebLookupState) {
  if (state.status === 'done')
    lastOutcome = state.otherFailed ? { status: 'failed', code: state.otherFailed } : { status: 'done', appliedIndex: state.appliedIndex ?? null }
  else if (state.status === 'failed') lastOutcome = state
  if (phase.kind !== 'ready' || !isCurrentMeal(mealId)) return
  // Label numbers beat a lookup that finishes late.
  if (phase.result.meal.ingredients.find((r) => r.id === rowId)?.origin === 'label_ocr') return
  phase = { ...phase, webLookups: { ...phase.webLookups, [rowId]: state } }
  emit()
}

/**
 * Apply a web-lookup option: swap the row's snapshot for the transcribed
 * published values. A LOCAL operation — the search already paid for every
 * option's data, so choosing between them costs nothing.
 */
export function applyWebOption(mealId: string, rowId: string, option: WebLookupOption, sourceUrl: string | null) {
  if (!isCurrentMeal(mealId)) return
  mutateMeal((meal) => ({
    ...meal,
    ingredients: meal.ingredients.map((r) => (r.id === rowId ? rowWithWebOption(r, option, sourceUrl) : r)),
  }))
}

/**
 * A lookup's own pick, applied without a tap only while the row still holds
 * the food it had when the lookup began (startFoodId). A food the user chose
 * by hand meanwhile stays: the lookup's options remain on the card to pick.
 * So does an option that prices one item on a row that is not one (see fitsOneItem).
 */
export function autoApplyWebOption(mealId: string, rowId: string, option: WebLookupOption, sourceUrl: string | null, startFoodId: string | null): boolean {
  const row = phase.kind === 'ready' && isCurrentMeal(mealId) ? phase.result.meal.ingredients.find((r) => r.id === rowId) : undefined
  if (!row || saving === mealId || row.sourceFoodId !== startFoodId || row.origin === 'label_ocr' || !fitsOneItem(row, option)) return false
  applyWebOption(mealId, rowId, option, sourceUrl)
  return true
}

/**
 * The user picked a different database match for a row ("did you mean…").
 *
 * Swaps in that food's per-100 g snapshot and keeps the grams: the amount on
 * the plate did not change because the label did. The row stops being an
 * estimate, and the remaining candidates stay available for another tap.
 */
export function applyCandidate(rowId: string, food: { foodId: string; nutrientSnapshot: IngredientRow['nutrientSnapshot'] }) {
  mutateMeal((meal) => ({
    ...meal,
    ingredients: meal.ingredients.map((r) =>
      r.id === rowId
        ? {
            ...r,
            sourceFoodId: food.foodId,
            nutrientSnapshot: food.nutrientSnapshot,
            origin: 'db_search' as const,
            isEstimate: false,
            // The user chose the food, so the match is no longer provisional.
            assumptions: r.assumptions.map((a) => (a.type === PROVISIONAL_MATCH ? { ...a, userConfirmed: true } : a)),
          }
        : r,
    ),
  }))
}

export function setLabelNote(mealId: string, rowId: string, label: LabelNote | null): void {
  const facts = phase.kind === 'ready' && isCurrentMeal(mealId) ? phase.printed?.[rowId] : undefined
  if (phase.kind !== 'ready' || !facts) return
  phase = { ...phase, printed: { ...phase.printed, [rowId]: { ...facts, label } } }
  emit()
}

export function setReviewFailure(mealId: string, failure: { code: string; message: string; detail?: string; via?: 'label' }): void {
  if (phase.kind !== 'ready' || !isCurrentMeal(mealId)) return
  phase = { ...phase, fixFailure: failure }
  emit()
}

/** One meal, one bill: a later call on the same scan adds to its meta. */
export function addScanCost(mealId: string, cost: { inputTokens: number; outputTokens: number; costUsd: number }): void {
  if (phase.kind !== 'ready' || !isCurrentMeal(mealId) || !phase.meta) return
  const m = phase.meta
  phase = {
    ...phase,
    meta: { ...m, inputTokens: m.inputTokens + cost.inputTokens, outputTokens: m.outputTokens + cost.outputTokens, costUsd: m.costUsd + cost.costUsd },
  }
  emit()
}

/**
 * A label photo added in review: the row takes the printed numbers, and keeps an amount the user
 * already typed or a scanned amount far from one serving (see withLabelRow). False when the meal or the row is gone.
 */
export function applyLabelRow(mealId: string, rowId: string, read: { row: IngredientRow; pack: PackAmount | null; amountIsServing: boolean }, key: string): boolean {
  if (phase.kind !== 'ready' || !isCurrentMeal(mealId) || saving === mealId) return false
  if (!phase.result.meal.ingredients.some((r) => r.id === rowId)) return false
  const scan = withLabelRow(phase.result, read.row, read.amountIsServing)
  const { meal, totals, mealBand, bands } = recomputeAfterEdit(scan.meal, scan.items)
  const { [rowId]: _looked, ...webLookups } = phase.webLookups
  const facts = phase.printed?.[rowId]
  const { fixFailure: _settled, ...ready } = phase
  phase = {
    ...ready,
    bands,
    webLookups,
    result: { ...scan, meal, totals, mealBand },
    ...(facts ? { printed: { ...phase.printed, [rowId]: { ...facts, pack: facts.pack ?? read.pack, label: 'applied' as const, panelKey: key } } } : {}),
  }
  emit()
  return true
}

export function reset() {
  saving = null
  setPhase({ kind: 'idle' })
}
