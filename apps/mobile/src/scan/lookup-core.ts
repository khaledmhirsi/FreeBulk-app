import {
  AMOUNT_ML,
  WebLookupResultZ,
  type AssumptionTag,
  type IngredientRow,
  type WebLookupOption,
  type WebLookupResult,
} from '@nutai/core-schema'
import { plausiblePublished } from '@nutai/clamp'
import { lookupDensity } from '@nutai/gram-engine'

export interface PackAmount {
  amount: number
  unit: 'g' | 'ml'
}

/** An option's pack size may differ from the printed one by this fraction (203 ml vs 200 ml). */
export const PACK_SIZE_TOLERANCE = 0.02

/**
 * A web-lookup reply worth using, or null. Options whose published numbers
 * break the clamp's bounds (kJ as kcal, a 1 g serving, sugar above carbs) are
 * dropped, so a row keeps its numbers and shows the lookup as failed rather
 * than showing absurd values as a cited fact. exact_index follows its option.
 */
export function usableWebLookup(raw: unknown): WebLookupResult | null {
  const parsed = WebLookupResultZ.safeParse(raw)
  if (!parsed.success || !parsed.data.found) return null
  const all = parsed.data.options
  const options = plausiblePublished(all)
  if (options.length === 0) return null
  const named = parsed.data.exact_index == null ? undefined : all[parsed.data.exact_index]
  const kept = named ? options.indexOf(named) : -1
  return { ...parsed.data, options, exact_index: kept >= 0 ? kept : null }
}

/**
 * The only way web numbers apply without a tap: a single option, or the one the
 * model marked exact when its printed pack size agrees with the photo's.
 */
export function autoApplyIndex(result: WebLookupResult, pack: PackAmount | null): number | null {
  if (result.options.length === 1) {
    const only = result.options[0]!
    // With no serving basis its values are per its own pack, so a different pack would misprice the row.
    return only.serving_g == null && only.serving_ml == null && packsDisagree(only, pack) ? null : 0
  }
  const i = result.exact_index
  const option = i == null ? undefined : result.options[i]
  if (i == null || !option) return null
  return packsDisagree(option, pack) ? null : i
}

/** Both pack sizes known and they differ in unit or by more than the tolerance. */
function packsDisagree(option: WebLookupOption, pack: PackAmount | null): boolean {
  if (!pack || option.pack_amount == null || option.pack_unit == null) return false
  return option.pack_unit !== pack.unit || Math.abs(option.pack_amount - pack.amount) / pack.amount > PACK_SIZE_TOLERANCE
}

/**
 * One serving's published weight beats a visual guess of the same single item (a
 * sandwich, a can). A scan that saw far more or far less than one serving (a
 * platter, a bite) saw a different amount, and that amount stays.
 */
export const nearOneServing = (grams: number, serving: number): boolean => grams >= serving * 0.5 && grams <= serving * 1.5

/** Kept on a row from its first web option: the grams it had before, so a second pick starts from the same amount. */
export const AMOUNT_BEFORE_LOOKUP = 'amount_before_lookup'

/**
 * With no serving weight an option's values are one item's, spread over whatever the row holds.
 * On a row the scan priced far from that (a platter of three sandwiches, a bite) that would log
 * one item's calories for all of it, so such an option is never applied without a tap.
 */
export function fitsOneItem(row: Pick<IngredientRow, 'grams' | 'nutrientSnapshot'>, option: WebLookupOption): boolean {
  if (option.serving_g != null || option.serving_ml != null) return true
  const rowKcal = (row.nutrientSnapshot.kcal * row.grams) / 100
  return !(rowKcal > 0) || nearOneServing(rowKcal, option.calories_kcal)
}

/**
 * Swap a row's snapshot for published values. Published values are per serving
 * (grams), per serving_ml (millilitres, converted with the row's density), or,
 * with neither, spread over the row's grams. The snapshot is per 100 g.
 */
export function rowWithWebOption(row: IngredientRow, option: WebLookupOption, sourceUrl: string | null): IngredientRow {
  // A weight the user typed, or a pack amount printed on the label, is fixed:
  // the published serving converts the values, it does not replace the amount.
  const fixed = row.gramPathway === 'user_edited' || row.gramPathway === 'packaged_exact'
  // Otherwise every pick is worked out from the amount the row had before its first one:
  // by a second pick, row.grams may be the first option's serving.
  const before = row.assumptions.find((a) => a.type === AMOUNT_BEFORE_LOOKUP)
  const scanned = fixed ? row.grams : (before?.gramsEquiv ?? row.grams)
  let assumptions: AssumptionTag[] = before ? row.assumptions : [...row.assumptions, { type: AMOUNT_BEFORE_LOOKUP, gramsEquiv: row.grams, userConfirmed: false }]
  let divisor = scanned
  const keeps = (serving: number) => fixed || (scanned > 0 && !nearOneServing(scanned, serving))
  let keepGrams = fixed
  if (option.serving_g != null) {
    divisor = option.serving_g
    keepGrams = keeps(divisor)
  } else if (option.serving_ml != null) {
    const tag = assumptions.find((a) => a.type === AMOUNT_ML && a.gPerMl != null)
    const density = lookupDensity(row.displayName)
    const gPerMl = tag?.gPerMl ?? (density.tier === 'default' ? 1 : density.gPerMl)
    divisor = option.serving_ml * gPerMl
    keepGrams = keeps(divisor)
    // A kept gram row (a 150 g yogurt) stays "150 g": only the values convert.
    if (!tag && !keepGrams) assumptions = [...assumptions, { type: AMOUNT_ML, gPerMl, userConfirmed: true }]
  }
  const per100 = divisor > 0 ? 100 / divisor : 0
  const scaled = (v: number | null | undefined) => (v == null ? null : v * per100)
  return {
    ...row,
    displayName: option.label,
    grams: keepGrams ? scanned : divisor,
    nutrientSnapshot: {
      kcal: option.calories_kcal * per100,
      protein_g: option.protein_g * per100,
      fat_g: option.fat_g * per100,
      carbs_g: option.carbs_g * per100,
      fiber_g: scaled(option.fiber_g),
      sugar_g: scaled(option.sugar_g),
      sodium_mg: scaled(option.sodium_mg),
    },
    assumptions,
    origin: 'web_lookup',
    sourceUrl,
    // Label-quality numbers: rounding rules plus serving variation, far
    // tighter than a visual estimate but never zero.
    bandHalfPct: 0.1,
    isEstimate: false,
  }
}

/**
 * The rows worth a paid web lookup: a database miss, or an item the model saw
 * a brand on. Row item-N is payload item N, so an added oil row (item-0-oil)
 * is never looked up and never shifts the next item's brand onto itself.
 */
export function lookupTargets<R extends { row: { id: string }; resolution: string }, S extends { brand?: string | null }>(
  items: readonly R[],
  sources: readonly S[],
  max: number,
): { item: R; source: S }[] {
  return sources
    .flatMap((source, i) => {
      const item = items.find((r) => r.row.id === `item-${i}`)
      return item && (item.resolution === 'miss' || source.brand != null) ? [{ item, source }] : []
    })
    .slice(0, max)
}

/** Only these failures say another model may succeed. */
const RETRY_ON_CHOSEN = new Set(['model-unavailable', 'error-retryable'])

/**
 * Ask the provider's cheapest model first, then at most once more on the user's chosen model:
 * when the failure is one another model can fix, or when it was the provider's bad moment (a
 * 5xx or a timeout), which is retried even when the chosen model is the cheapest. A timed-out
 * lookup may have been billed; one retry of a search that costs a fraction of a scan is the
 * smaller harm than a row left with no way forward.
 */
export async function lookupOnCheapest<T extends { ok: boolean; error?: { kind: string; httpStatus?: number } }>(
  run: (model: string) => Promise<T>,
  models: { cheapest: string; chosen: string },
): Promise<T> {
  const first = await run(models.cheapest)
  if (first.ok || !first.error) return first
  const badMoment = first.error.kind === 'timeout-ambiguous' || (first.error.httpStatus ?? 0) >= 500
  const otherModel = models.chosen !== models.cheapest && RETRY_ON_CHOSEN.has(first.error.kind)
  return badMoment || otherModel ? run(models.chosen) : first
}

/** What the web-lookup card under a row shows. Nothing applied: the options. Once a pick was applied, only "Not right?" until the user doubts it. */
export function lookupCardView(i: {
  optionCount: number
  hasQuestion: boolean
  appliedIndex: number | null | undefined
  reopened: boolean
}): 'none' | 'not-right' | 'full' {
  if (i.appliedIndex != null) return i.reopened ? 'full' : 'not-right'
  return i.optionCount > 0 ? 'full' : 'none'
}

/**
 * The web-lookup card is offering its options with none applied yet. While it does, it is the row's
 * one way to choose the food: the database's own "Choose the food" menu stays out of the card.
 */
export function offersWebOptions(state: { status: string; result?: { options: readonly unknown[] }; appliedIndex?: number | null } | undefined): boolean {
  return state?.status === 'done' && state.appliedIndex == null && (state.result?.options.length ?? 0) > 0
}

/** The last settled brand lookup, as the Support screen keeps it: status and failure code only, never the reply. */
export type LookupOutcome = { status: 'done'; appliedIndex?: number | null } | { status: 'failed'; code?: string } | null

export function lookupOutcomeText(o: LookupOutcome): string {
  if (o == null) return 'Not used yet'
  if (o.status === 'done') return o.appliedIndex != null ? 'Applied a match' : 'Found options to choose from'
  return o.code ? `Failed: ${o.code}` : 'Found nothing'
}
