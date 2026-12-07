import { bandTier } from '@nutai/confidence'
import type { DbAdapter } from '@nutai/db-adapter'

/**
 * "Includes N estimates" for a day's total, and why each item is one.
 *
 * One rule for Home's count and the meal screen's per-item label, so the two
 * never disagree. An item is an estimate when its nutrition is a guess (a model
 * estimate with no database match, a quick add the user typed, a generic
 * restaurant recipe) or when its portion was not stated, confirmed or weighed:
 * it carries a range above the "none" tier and the user has not typed its grams.
 * A barcode, a printed label, or a food whose grams the user set is not.
 */
export interface LoggedItemTrust {
  isEstimate: boolean
  /** Null for items logged without a range (search, quick add). */
  bandHalfPct: number | null
  gramPathway?: string | null
  portionSource?: string | null
  assumptions?: ReadonlyArray<{ type: string }>
}

export type EstimateReason = 'AI estimate' | 'your estimate' | 'generic restaurant item' | 'portion estimated'

/** Marks a row whose nutrition is USDA's generic figure for a restaurant order, not one kitchen's recipe. */
export const GENERIC_RESTAURANT = 'generic_restaurant'

/** Why the item is an estimate, or null when it is not one. */
export function estimateReason(item: LoggedItemTrust): EstimateReason | null {
  if (item.portionSource === 'manual_custom') return 'your estimate'
  if (item.isEstimate) return 'AI estimate'
  // Typing the grams fixes the portion, not someone else's recipe.
  if (item.assumptions?.some((a) => a.type === GENERIC_RESTAURANT)) return 'generic restaurant item'
  if (item.gramPathway !== 'user_edited' && bandTier(item.bandHalfPct ?? 0) !== 'none') return 'portion estimated'
  return null
}

export function isEstimateItem(item: LoggedItemTrust): boolean {
  return estimateReason(item) !== null
}

export function countEstimates(items: readonly LoggedItemTrust[]): number {
  return items.filter(isEstimateItem).length
}

interface TrustRow {
  id: number
  is_estimate: number
  band_half_pct: number | null
  gram_pathway: string | null
  portion_source: string | null
  assumptions_json: string | null
}

const TRUST_SELECT = `SELECT li.id, li.is_estimate, li.band_half_pct, li.gram_pathway, li.portion_source, li.assumptions_json
  FROM log_items li JOIN meals m ON m.id = li.meal_id`

function toTrust(r: TrustRow): LoggedItemTrust {
  let assumptions: Array<{ type: string }> = []
  try {
    const parsed: unknown = JSON.parse(r.assumptions_json ?? '[]')
    if (Array.isArray(parsed)) assumptions = parsed as Array<{ type: string }>
  } catch {
    // A malformed blob reads as no assumptions, never as a crash.
  }
  return {
    isEstimate: r.is_estimate === 1,
    bandHalfPct: r.band_half_pct,
    gramPathway: r.gram_pathway,
    portionSource: r.portion_source,
    assumptions,
  }
}

/** How many of the items counted in `date`'s total are estimates. Same meal filter as dayTotalsCore. */
export async function estimatesForDayCore(h: DbAdapter, date: string): Promise<number> {
  const rows = await h.all<TrustRow>(`${TRUST_SELECT} WHERE m.local_date = ? AND m.analysis_status IN ('complete','manual')`, [date])
  return countEstimates(rows.map(toTrust))
}

/** Per item of one meal, by item id: the same reason Home counts, plus the range to show with it. */
export async function itemTrustForMealCore(
  h: DbAdapter,
  mealId: number,
): Promise<Map<number, { reason: EstimateReason | null; bandHalfPct: number | null }>> {
  const rows = await h.all<TrustRow>(`${TRUST_SELECT} WHERE li.meal_id = ? ORDER BY li.sort_order, li.id`, [mealId])
  return new Map(rows.map((r) => [r.id, { reason: estimateReason(toTrust(r)), bandHalfPct: r.band_half_pct }]))
}
