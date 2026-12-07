import type { DbAdapter } from '@nutai/db-adapter'
import { normalizeGtin } from './gtin.js'
import { matchLadder, rungKeepsName } from './query.js'
import {
  type Candidate,
  type ResolutionOutcome,
  type ScoredCandidate,
  type ScoringContext,
  collapseDuplicates,
  decideOutcome,
  scoreCandidates,
} from './scoring.js'

export * from './gtin.js'
export * from './query.js'
export * from './scoring.js'

/**
 * Nutrition resolution — food name to database row.
 *
 * SPEC-accuracy-engine.md §5. The stage between "the model says this is grilled
 * chicken breast" and "165 kcal per 100 g, from FDC row 171077".
 *
 * Everything here is offline. No network call has ever been part of this stage,
 * on either inference path, which is what makes the whole repair loop free.
 */

export interface ResolvedFood {
  foodId: string
  name: string
  brand: string | null
  /** Per-100 g. Always. There is exactly one computational basis. */
  energyKcal: number | null
  proteinG: number | null
  fatG: number | null
  carbG: number | null
  fiberG: number | null
  sugarG: number | null
  sodiumMg: number | null
  servingSizeG: number | null
  servingDesc: string | null
  license: string
  source: string
}

// 300, not 50: BM25 favours short names, so at 50 a bare "milk" never even saw
// "Milk, whole, 3.25% milkfat, …" (rank > 50 of 221). Scoring decides, not BM25.
const CANDIDATE_SQL = `
SELECT f.id            AS foodId,
       f.name          AS name,
       b.canonical_name AS brand,
       f.category      AS category,
       f.prep_facet    AS prepFacet,
       f.basis_confidence AS basisConfidence,
       f.serving_size_g   AS servingSizeG,
       f.energy_kcal      AS energyKcal,
       f.popularity_rank  AS popularityRank,
       f.completeness_score AS completenessScore,
       f.source         AS source,
       bm25(food_fts, 10.0, 8.0, 4.0) AS rawBm25
FROM food_fts
JOIN foods f ON f.id = food_fts.rowid
LEFT JOIN brands b ON b.id = f.brand_id
WHERE food_fts MATCH ?
ORDER BY rawBm25
LIMIT 300
`

const FOOD_BY_ID_SQL = `
SELECT f.id AS foodId, f.name AS name, b.canonical_name AS brand,
       f.energy_kcal AS energyKcal, f.protein_g AS proteinG, f.fat_g AS fatG,
       f.carb_g AS carbG, f.fiber_g AS fiberG, f.sugar_g AS sugarG,
       f.sodium_mg AS sodiumMg, f.serving_size_g AS servingSizeG,
       f.serving_desc AS servingDesc, f.license AS license, f.source AS source
FROM foods f
LEFT JOIN brands b ON b.id = f.brand_id
WHERE f.id = ?
`

/**
 * Barcode path — deterministic, single row, no scoring.
 *
 * Normalizes to a canonical 13-digit GTIN first, so a UPC-A scanned off a US
 * package finds the same row as its EAN-13 equivalent. Skipping that step
 * produces the most confusing bug class available here: the barcode is in the
 * database, the scan succeeds, and the lookup misses.
 */
/**
 * SQLite returns `foods.id` as an INTEGER, but every consumer treats a food id as
 * an opaque string key (it is also used for `user_foods:` and `fdc:` prefixed
 * concept keys). Coercing at this boundary keeps the declared type honest —
 * without it, TypeScript believes `foodId: string` while the runtime hands back a
 * number, and every `===` comparison downstream silently fails.
 */
function coerceIds<T extends { foodId: unknown }>(row: T | null): (Omit<T, 'foodId'> & { foodId: string }) | null {
  return row == null ? null : { ...row, foodId: String(row.foodId) }
}

export async function resolveByBarcode(
  db: DbAdapter,
  rawBarcode: string,
): Promise<ResolvedFood | null> {
  const gtin = normalizeGtin(rawBarcode)
  if (!gtin) return null

  // Match the stored value whether it was indexed zero-padded or not.
  const unpadded = gtin.replace(/^0+/, '')
  const row = await db.get<ResolvedFood>(
    `${FOOD_BY_ID_SQL.replace('WHERE f.id = ?', 'WHERE f.barcode = ? OR f.barcode = ?')}`,
    [gtin, unpadded],
  )
  return coerceIds(row)
}

export async function loadFood(db: DbAdapter, foodId: string): Promise<ResolvedFood | null> {
  return coerceIds(await db.get<ResolvedFood>(FOOD_BY_ID_SQL, [foodId]))
}

export interface ResolveResult {
  outcome: ResolutionOutcome
  /** How far down the broadening ladder we had to go. 0 = exact first try. */
  ladderStep: number
  /** True when every rung returned nothing — this is what the 5% trigger counts. */
  zeroHit: boolean
}

/**
 * Text resolution: FTS5 candidate generation, six-signal scoring, and the
 * two-part auto-accept decision.
 */
export async function resolveByText(
  db: DbAdapter,
  ctx: ScoringContext,
): Promise<ResolveResult> {
  const hit = await rankedCandidates(db, ctx)
  if (!hit) return { outcome: { kind: 'miss' }, ladderStep: matchLadder(ctx.canonicalFoodKey).length, zeroHit: true }
  const outcome = decideOutcome(hit.scored)
  // A rung that dropped part of the food's name found a row for part of the
  // dish. That is never the food: the caller keeps the model's own estimate,
  // with these rows still offered as a pick.
  if (outcome.kind !== 'miss' && !rungKeepsName(ctx.canonicalFoodKey, hit.step)) {
    return { outcome: { kind: 'miss', candidates: hit.scored.slice(0, 5) }, ladderStep: hit.step, zeroHit: false }
  }
  return { outcome, ladderStep: hit.step, zeroHit: false }
}

/**
 * The first ladder rung that returns rows, scored and de-duplicated. Shared by
 * resolution (which turns it into a decision) and search (which lists it).
 */
async function rankedCandidates(
  db: DbAdapter,
  ctx: ScoringContext,
): Promise<{ scored: ScoredCandidate[]; step: number } | null> {
  const ladder = matchLadder(ctx.canonicalFoodKey)

  for (let step = 0; step < ladder.length; step++) {
    const expr = ladder[step]
    if (!expr) continue

    let rows: Candidate[]
    try {
      rows = await db.all<Candidate>(CANDIDATE_SQL, [expr])
    } catch {
      // A malformed MATCH expression must not take down a scan. Move down the
      // ladder rather than surfacing a SQL error to someone photographing lunch.
      continue
    }

    if (rows.length === 0) continue

    // Same integer-vs-string coercion as loadFood — candidate ids flow straight
    // into loadFood and into IngredientRow.sourceFoodId.
    const scored = collapseDuplicates(
      scoreCandidates(
        rows.map((r) => ({ ...r, foodId: String(r.foodId) })),
        ctx,
      ),
    )
    return { scored, step }
  }
  return null
}

/**
 * Ranked rows for a search box: same candidates and scoring as resolveByText,
 * but a LIST, never a decision. A search screen that auto-accepted would show
 * one row for "milk" and hide skim, 2% and every brand.
 */
export async function searchFoods(
  db: DbAdapter,
  query: string,
  opts: { limit?: number; observedBrand?: string | null } = {},
): Promise<ScoredCandidate[]> {
  const hit = await rankedCandidates(db, {
    canonicalFoodKey: query,
    observedBrand: opts.observedBrand ?? null,
    prepFacet: null,
    modelCategory: null,
    estimatedGrams: null,
  })
  return hit ? hit.scored.slice(0, opts.limit ?? 20) : []
}
