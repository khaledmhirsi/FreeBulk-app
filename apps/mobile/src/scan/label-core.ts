import { AMOUNT_ML, LabelPayloadZ, type AssumptionTag, type IngredientRow, type LabelPayload } from '@nutai/core-schema'
import { caloriesFromMacros, publishedNutritionFlags, type PublishedNutrition } from '@nutai/clamp'
import { GRAM_BOUNDS, lookupDensity } from '@nutai/gram-engine'
import { singleServePack } from '@nutai/repair'
import type { PackAmount } from './lookup-core'

/**
 * Label-reply checks with no React Native imports, tested under Node.
 *
 * The label prompt says an unlisted nutrient is null, and a US "Calories 0" panel often leaves
 * fat or protein off ("not a significant source"). A 0 kcal food cannot carry macros, so on a
 * printed 0 kcal those nulls are zeros; anywhere else a missing macro still fails validation.
 */
export function fillZeroKcalMacros(raw: unknown): unknown {
  const per = (raw as { per_serving?: Record<string, unknown> } | null)?.per_serving
  if (per == null || typeof per !== 'object' || per.calories_kcal !== 0) return raw
  const filled = { ...per }
  for (const k of ['protein_g', 'carbs_g', 'fat_g']) if (filled[k] == null) filled[k] = 0
  return { ...(raw as object), per_serving: filled }
}

const PANEL_NULLABLE = ['product_name', 'serving_desc', 'serving_g', 'serving_ml', 'servings_per_container', 'pack_net_amount', 'pack_net_unit']
const PER_SERVING_NULLABLE = ['fiber_g', 'sugar_g', 'sodium_mg']

/** The Anthropic schema leaves a panel's nullable fields out instead of sending null (its union limit); absent reads as null. */
function fillAbsentNulls(raw: unknown): unknown {
  if (raw == null || typeof raw !== 'object') return raw
  const out: Record<string, unknown> = { ...(raw as Record<string, unknown>) }
  for (const k of PANEL_NULLABLE) if (!(k in out)) out[k] = null
  const per = out.per_serving
  if (per != null && typeof per === 'object') {
    const filled: Record<string, unknown> = { ...(per as Record<string, unknown>) }
    for (const k of PER_SERVING_NULLABLE) if (!(k in filled)) filled[k] = null
    out.per_serving = filled
  }
  return out
}

/**
 * False for the reply the prompt asks for when the photo is not a label: every field null and
 * every per-serving number 0. A real panel gives a serving line, a name, or a non-zero number.
 */
export function labelWasRead(label: LabelPayload): boolean {
  const p = label.per_serving
  return (
    label.product_name != null ||
    label.serving_desc != null ||
    label.serving_g != null ||
    label.serving_ml != null ||
    label.servings_per_container != null ||
    [p.calories_kcal, p.protein_g, p.carbs_g, p.fat_g, p.fiber_g, p.sugar_g, p.sodium_mg].some((v) => v != null && v !== 0)
  )
}

/** Below this many kcal from macros a printed 0 kcal is honest (diet soda, black coffee). */
const ZERO_KCAL_MAX_MACRO_KCAL = 5

/**
 * False when the read has no usable energy figure: missing, negative, non-finite, or a 0 kcal
 * line next to macros that supply real energy (a missed calories line, not a zero-calorie food).
 */
export function labelEnergyRead(n: Omit<PublishedNutrition, 'serving_g'>): boolean {
  const values = [n.calories_kcal, n.protein_g, n.carbs_g, n.fat_g]
  if (values.some((v) => !Number.isFinite(v) || v < 0)) return false
  return n.calories_kcal > 0 || caloriesFromMacros(n) < ZERO_KCAL_MAX_MACRO_KCAL
}

export type LabelFailureCode = 'LABEL-NOT-LEGIBLE' | 'LABEL-NO-SERVING' | 'LABEL-IMPLAUSIBLE'
/** What the item list already knows: the pack size read from the front of the pack, and its name. */
export interface LabelContext {
  pack?: PackAmount | null
  name?: string | null
}
export type LabelRead =
  /** amountIsServing: the row's amount is one printed serving, not the printed pack. */
  | { ok: true; row: IngredientRow; pack: PackAmount | null; amountIsServing: boolean }
  | { ok: false; code: LabelFailureCode; detail?: string; message: string }

const NOT_LEGIBLE = 'That does not look like a legible nutrition label. Get the whole panel in frame, flat and well lit.'

/** Which fields a label reply broke, for the failure's detail line. */
const brokenFields = (e: { issues: readonly { path: readonly PropertyKey[] }[] }): string =>
  [...new Set(e.issues.map((i) => i.path.join('.') || 'payload'))].slice(0, 3).join(', ')

/**
 * One panel in, one row or one named failure out. The panel may be per serving or per 100, in g or
 * ml. The row's amount is the printed pack when it is one serving (one serving or less per
 * container, or a single-serve size), else one serving (100 g or ml for a per-100 panel); its snapshot is
 * per 100 g, so a per-100 panel and a per-serving panel of the same food give the same row.
 */
export function readLabel(raw: unknown, rowId: string, from: LabelContext = {}): LabelRead {
  const parsed = LabelPayloadZ.safeParse(fillZeroKcalMacros(fillAbsentNulls(raw)))
  if (!parsed.success || !labelWasRead(parsed.data) || !labelEnergyRead(parsed.data.per_serving)) {
    return {
      ok: false,
      code: 'LABEL-NOT-LEGIBLE',
      detail: !parsed.success
        ? brokenFields(parsed.error)
        : labelWasRead(parsed.data)
          ? 'calories do not fit the macros'
          : 'the reply says no label was found',
      message: NOT_LEGIBLE,
    }
  }
  const label = parsed.data
  const p = label.per_serving

  const name = from.name ?? label.product_name ?? null
  const density = lookupDensity(name ?? '')
  const d = density.tier === 'default' ? 1 : density.gPerMl
  const servingGrams = label.serving_g ?? (label.serving_ml != null ? label.serving_ml * d : null)
  if (servingGrams == null) {
    return {
      ok: false,
      code: 'LABEL-NO-SERVING',
      message:
        'The label was read, but it prints no serving size in grams or ml, so the numbers cannot be scaled. Include the serving-size line in the photo.',
    }
  }
  // A misread panel (kJ as kcal, sugar above carbs) fails the clamp's bounds and is not logged as a printed fact.
  if (publishedNutritionFlags({ serving_g: servingGrams, ...p }).length > 0) {
    return { ok: false, code: 'LABEL-IMPLAUSIBLE', message: "These numbers don't add up. Retake the photo closer to the table." }
  }

  // The panel's own pack wins; else the one read from the front of the pack.
  const pack: PackAmount | null =
    label.pack_net_amount != null && (label.pack_net_unit === 'g' || label.pack_net_unit === 'ml')
      ? { amount: label.pack_net_amount, unit: label.pack_net_unit }
      : (from.pack ?? null)
  const packGrams = pack == null ? null : pack.unit === 'ml' ? pack.amount * d : pack.amount
  // No servings line says nothing about the pack: a 500 g bag with a per-100 g panel starts at 100 g.
  const singleServe =
    (label.servings_per_container != null && label.servings_per_container <= 1) ||
    (pack != null && singleServePack({ pack_net_amount: pack.amount, pack_net_unit: pack.unit }))
  const packUsable = packGrams != null && singleServe && packGrams >= GRAM_BOUNDS[0] && packGrams <= GRAM_BOUNDS[1]
  const grams = packUsable ? packGrams : servingGrams
  const fromMl = packUsable ? pack!.unit === 'ml' : label.serving_g == null
  const assumptions: AssumptionTag[] = fromMl ? [{ type: AMOUNT_ML, gPerMl: d, userConfirmed: true }] : []

  const per100 = 100 / servingGrams
  const scale = (v: number | null) => (v == null ? null : v * per100)
  return {
    ok: true,
    row: {
      id: rowId,
      displayName: name ?? 'Labeled item',
      sourceFoodId: null,
      grams,
      nutrientSnapshot: {
        kcal: p.calories_kcal * per100,
        protein_g: p.protein_g * per100,
        fat_g: p.fat_g * per100,
        carbs_g: p.carbs_g * per100,
        fiber_g: scale(p.fiber_g),
        sugar_g: scale(p.sugar_g),
        sodium_mg: scale(p.sodium_mg),
      },
      origin: 'label_ocr',
      gramPathway: 'packaged_exact',
      bandHalfPct: 0.05,
      isEstimate: false,
      assumptions,
    },
    pack,
    amountIsServing: !packUsable,
  }
}

/** Failures where the photo itself is the problem: the failure screen offers Retake Photo, not a resend. */
export const needsRetake = (code: string): boolean =>
  /^(MEAL-PHOTO-READ|MEAL-NOT-FOOD)$/.test(code)

/** Failures the setup screen fixes: no key, a rejected key, an empty balance, or a model the account cannot use. */
export const opensSetup = (failureKind: string | undefined): boolean =>
  failureKind === 'no-key' || failureKind === 'key-invalid' || failureKind === 'quota-exhausted' || failureKind === 'model-unavailable'
