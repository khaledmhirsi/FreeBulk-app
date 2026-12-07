import { AMOUNT_ML, type AssumptionTag } from '@nutai/core-schema'

/**
 * Drinks are stored in grams. A row tagged amount_ml also carries its density,
 * and the screens show and edit it in ml. Nothing here touches storage.
 */

/** Grams per ml of an ml row; null for a grams row or a density that cannot be used. */
export function gPerMlOf(assumptions: ReadonlyArray<AssumptionTag> | null | undefined): number | null {
  const k = assumptions?.find((a) => a.type === AMOUNT_ML)?.gPerMl
  return typeof k === 'number' && Number.isFinite(k) && k > 0 ? k : null
}

/** The same, from a log_items.assumptions_json cell. Never throws. */
export function gPerMlFromJson(json: string | null): number | null {
  if (!json) return null
  try {
    const parsed: unknown = JSON.parse(json)
    return Array.isArray(parsed) ? gPerMlOf(parsed as AssumptionTag[]) : null
  } catch {
    return null
  }
}

export function shownAmount(grams: number, gPerMl: number | null): { value: number; unit: 'g' | 'ml' } {
  return gPerMl == null ? { value: grams, unit: 'g' } : { value: grams / gPerMl, unit: 'ml' }
}

export function gramsFromShown(value: number, gPerMl: number | null): number {
  return gPerMl == null ? value : value * gPerMl
}

/** The largest amount one item can be typed as, in the unit shown (g or ml). Matches Food Search. */
export const AMOUNT_MAX = 5000

/**
 * One reading of a typed amount: "1,000" or "2.000" (groups of three after one to three digits) is
 * thousands; otherwise digits with at most one comma or dot decimal ("1,5" is 1.5). Above 0 and at most
 * AMOUNT_MAX. Null for anything else ("12abc", "1,5,3", empty, zero, too big), so no screen guesses a number.
 */
export function parseAmount(text: string): number | null {
  const t = text.trim()
  const thousands = /^[1-9]\d{0,2}([.,])\d{3}(?:\1\d{3})*$/.test(t)
  if (!thousands && !/^\d+(?:[.,]\d+)?$/.test(t)) return null
  const n = Number(thousands ? t.replace(/[.,]/g, '') : t.replace(',', '.'))
  return n > 0 && n <= AMOUNT_MAX ? n : null
}

/**
 * The one-line hint for a typed amount that will not be used, saying what still counts
 * (`current`, in the shown unit); null while the field is empty or fine.
 */
export function amountHint(text: string, current: number, unit: 'g' | 'ml'): string | null {
  if (text.trim() === '' || parseAmount(text) != null) return null
  return `Not used. Still counting ${Math.round(current).toLocaleString('en-US')} ${unit}. Enter more than 0 and up to ${AMOUNT_MAX.toLocaleString('en-US')} ${unit}.`
}

/** The pack in the row's grams; null for an ml pack on a row with no density, or a non-positive amount. */
export function packGramsFor(pack: { amount: number; unit: 'g' | 'ml' }, gPerMl: number | null): number | null {
  if (!(pack.amount > 0)) return null
  if (pack.unit === 'g') return pack.amount
  return gPerMl == null ? null : pack.amount * gPerMl
}
