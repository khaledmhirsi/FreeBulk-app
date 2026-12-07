/**
 * Candidate scoring.
 *
 * SPEC-accuracy-engine.md §5.5. Six signals plus one penalty, combined linearly.
 * The weights are tunable constants to be fitted against real dogfood logs — they
 * are a reasoned starting point, not final numbers, and they live here in one
 * place precisely so fitting them is a one-file change.
 */

export interface Candidate {
  foodId: string
  name: string
  brand: string | null
  category: string | null
  prepFacet: string | null
  basisConfidence: 'high' | 'low'
  servingSizeG: number | null
  energyKcal: number | null
  popularityRank: number | null
  completenessScore: number | null
  /** FTS5 bm25(): more negative is more relevant. Normalized before use. */
  rawBm25: number
  /** True when this row came from the brand-filtered query. */
  brandFiltered?: boolean
  /** fdc_foundation | fdc_sr_legacy | … — the dataset the row came from. */
  source?: string | null
  /** Typical portion range for this row, from food_portions. */
  typicalGramsMin?: number | null
  typicalGramsMax?: number | null
}

export interface ScoringContext {
  /** What the model asked for. */
  canonicalFoodKey: string
  /** Brand text read off packaging, if any. An observation, not an inference. */
  observedBrand: string | null
  /** grilled | fried | raw | ... from the model's cooking cues. */
  prepFacet: string | null
  modelCategory: string | null
  /** The gram engine's estimate, used for portion plausibility. */
  estimatedGrams: number | null
}

export const WEIGHTS = {
  /**
   * Zero on purpose. Every candidate on a ladder rung already matched the query
   * tokens (FTS AND), so what BM25 still varies on is mostly name LENGTH — and
   * USDA's boilerplate parentheticals ("Includes foods for USDA's Food
   * Distribution Program") made it prefer "Apples, raw, without skin" over the
   * default apple. `coverage` measures fit directly. Kept in the breakdown for
   * diagnostics.
   */
  bm25: 0,
  /** The food itself: "Milk, whole" vs "Cheese, ricotta, whole milk". Strongest signal. */
  headMatch: 0.35,
  /** Extra qualifiers that name a different variant ("pita", "glutinous", "frozen"). */
  coverage: 0.3,
  /** Large, because directly-observed packaging text is an observation. */
  brandMatch: 0.2,
  prepMatch: 0.15,
  categoryPrior: 0.1,
  portionPlausibility: 0.1,
  /**
   * Zero: the corpus has no real popularity data — the build writes insertion
   * order into popularity_rank, so this "prior" was a bias toward low row ids.
   */
  popularityPrior: 0,
  /** v1.x only. */
  embeddingCosine: 0,
  basisAmbiguityPenalty: 0.15,
} as const

/**
 * Auto-accept thresholds. BOTH must hold.
 *
 * The two-part rule is the structurally important part:
 *   - An absolute floor alone would auto-accept a mediocre top score just because
 *     nothing else came close — a genuinely novel dish with five equally-bad
 *     candidates.
 *   - A relative-gap rule alone would auto-accept a great score sitting beside an
 *     almost-as-great near-duplicate — two branded SKUs of the same product at
 *     different pack sizes — when the user really should glance at it.
 */
/**
 * Below this, even the best candidate is probably a different food ("Pickle
 * relish, hamburger" for a hamburger scores 0.15). Not higher: USDA files some
 * foods three segments deep ("Squash, summer, zucchini" scores 0.28 for
 * "zucchini") and those must stay a provisional match, not an estimate. The honest fallback is the model's own
 * labelled estimate, with the candidates still offered for one tap.
 */
export const MISS_BELOW = 0.2

export const AUTO_ACCEPT = {
  /**
   * Fitted against the staple suite (resolver.corpus.test.ts) on the real corpus:
   * every staple whose USDA row is unambiguous clears it, and no wrong top row does.
   * Scores are normalised over the signals that APPLY to a query, so an unbranded
   * apple is no longer capped below the floor by a brand weight it can never earn.
   */
  minScore: 0.75,
  minGap: 0.08,
} as const

/**
 * FTS5 bm25() returns more-negative-is-more-relevant and is unbounded. Map the
 * result set onto 0-1 by its own range, so a query whose best hit is weak does not
 * get a free 1.0 just for being the best of a bad set — which is exactly what the
 * absolute auto-accept floor then catches.
 */
export function normalizeBm25(candidates: readonly Candidate[]): Map<string, number> {
  const out = new Map<string, number>()
  if (candidates.length === 0) return out

  const scores = candidates.map((c) => -c.rawBm25)
  const min = Math.min(...scores)
  const max = Math.max(...scores)
  const range = max - min

  candidates.forEach((c, i) => {
    const s = scores[i] ?? 0
    // A single candidate, or an all-equal set, gets a neutral 0.5 rather than a
    // free 1.0 — being the only option is not evidence of being a good one.
    out.set(c.foodId, range === 0 ? 0.5 : (s - min) / range)
  })
  return out
}

function normalizeText(s: string): string {
  return s.trim().toLowerCase().replace(/[^a-z0-9\s]/g, ' ').replace(/\s+/g, ' ')
}

// ---------------------------------------------------------------------------
// Name analysis — USDA names are "Head, qualifier, qualifier, …"
// ---------------------------------------------------------------------------

/**
 * Only "(Includes …)" parentheticals are boilerplate ("Includes foods for USDA's
 * Food Distribution Program"). Others are real qualifiers — "(Alaska Native)",
 * "(fat free or skim)" — and must be scored like any other word.
 */
const PARENTHETICAL = /\(\s*includes?\b[^)]*\)/gi

/** Consistent, crude stemming. It only has to agree with itself on both sides. */
function stem(w: string): string {
  let t = w
  // "strawberries"/"strawberry" and "cookies"/"cookie" must meet in one form.
  if (t.length > 4 && t.endsWith('ies')) t = t.slice(0, -1)
  else if (t.length > 3 && /[^aeiou]y$/.test(t)) t = `${t.slice(0, -1)}ie`
  else if (t.length > 4 && t.endsWith('oes')) t = t.slice(0, -2)
  else if (t.length > 3 && t.endsWith('s') && !t.endsWith('ss')) t = t.slice(0, -1)
  if (t.length > 5 && t.endsWith('ed')) t = t.slice(0, -2)
  return t
}

/** Same pairs as QUERY_SYNONYMS in query.ts, in stemmed form, applied to both sides. */
const CANONICAL: Readonly<Record<string, string>> = {
  bun: 'roll',
  coke: 'cola',
  yoghurt: 'yogurt',
  oatmeal: 'oat',
  ketchup: 'catsup',
}

function words(text: string): string[] {
  return text
    .toLowerCase()
    .replace(PARENTHETICAL, ' ')
    // A cooking method, not a texture: "cooked, dry heat" must not make "dry" neutral,
    // or "Milk, dry, whole" (powder) passes for whole milk.
    .replace(/\b(dry|moist) heat\b/g, 'cooked')
    // Egg doneness, not texture: "hard" alone must stay a qualifier ("Rolls, hard").
    .replace(/\b(hard|soft)[- ]boiled\b/g, 'boiled')
    // Stemmed, "browned" is "brown": brown rice would pass for a cooking state.
    .replace(/\bbrowned\b/g, 'cooked')
    .replace(/[^a-z0-9%]+/g, ' ')
    .split(' ')
    .filter(Boolean)
    .map(stem)
    .map((w) => CANONICAL[w] ?? w)
}

function segments(text: string): string[][] {
  return text.replace(PARENTHETICAL, ' ').split(',').map(words).filter((w) => w.length > 0)
}

const PREP_WORDS = new Set(
  ['raw', 'cooked', 'boiled', 'roasted', 'baked', 'fried', 'grilled', 'broiled', 'steamed', 'stewed', 'braised',
    'microwaved', 'toasted', 'poached', 'sauteed', 'scrambled', 'oven', 'pan', 'stir',
    'broil'].map(stem),
)
const COOKED_WORDS = new Set([...PREP_WORDS].filter((w) => w !== stem('raw')))

/**
 * Qualifiers that describe the ordinary version of a food, so their presence
 * says nothing against a match: "Rice, white, long-grain, regular, enriched,
 * cooked" IS plain white rice. Everything else extra names a variant.
 */
const DEFAULT_WORDS = new Set(
  ['with', 'and', 'or', 'in', 'of', 'the', 'a', 'd', 'e', 'includes', 'include', 'from', 'regular', 'enriched',
    'unenriched', 'commercially', 'commercial', 'prepared', 'plain', 'all', 'types', 'type', 'varieties', 'variety',
    'mature', 'seeds', 'salt', 'skin', 'flesh', 'fresh', 'broiler', 'fryer', 'meat', 'only', 'boneless', 'skinless',
    'salad', 'cooking', 'year', 'round', 'average', 'long', 'grain', 'grade', 'nfs', 'ns', 'as', 'to',
    'style', 'smooth', 'creamy', 'added', 'vitamin', 'vitamins', 'milkfat', 'fortified', 'tap', 'water', 'usda',
    'program', 'distribution', 'food', 'foods', 'retail', 'cut', 'separable', 'lean'].map(stem),
)

/** First-segment words that are USDA filing categories rather than the food: "Fish, salmon, …". */
const CATEGORY_HEADS = new Set(
  ['fish', 'beverages', 'beverage', 'nuts', 'seeds', 'spices', 'cereals', 'pork', 'crustaceans', 'mollusks',
    'alcoholic beverage', 'game meat', 'snacks'].map((h) => words(h).join(' ')),
)

function queryHead(ctx: ScoringContext): string[] {
  return segments(ctx.canonicalFoodKey)[0] ?? []
}

function queryWords(ctx: ScoringContext): Set<string> {
  return new Set(words(ctx.canonicalFoodKey))
}

const subset = (a: readonly string[], b: ReadonlySet<string>) => a.every((w) => b.has(w))

/**
 * Is the candidate the same FOOD the model named, before any qualifiers?
 *
 *   1.0  same head ("Bananas" ~ "banana")
 *   0.95 USDA category filing, food in the next segments ("Fish, salmon" ~ "salmon")
 *   0.9  inverted head ("Oil, olive" ~ "olive oil"; "Chicken, …, breast" ~ "chicken breast")
 *   0.3  a more specific food that contains the name ("Rose-apples" ~ "apple")
 *   0    a different food ("Cheese, ricotta, whole milk" ~ "milk")
 */
export function headMatch(c: Candidate, ctx: ScoringContext): number {
  const q = queryHead(ctx)
  if (q.length === 0) return 0.5
  const segs = segments(c.name)
  const head = segs[0] ?? []
  const qSet = new Set(q)
  const headSet = new Set(head)

  if (head.length === q.length && subset(head, qSet)) return 1

  if (CATEGORY_HEADS.has(head.join(' '))) {
    // The food is the next segment: "Fish, salmon" ~ salmon, but "Snacks, granola
    // bars" is not granola. Allow one filler segment: "Pork, cured, bacon".
    const second = segs[1] ?? []
    if (second.length === q.length && subset(second, qSet)) return 0.95
    if (subset(q, new Set(second))) return 0.3
    if (subset(q, new Set([...second, ...(segs[2] ?? [])]))) return 0.9
  }

  const all = new Set(segs.flat())
  if (subset(head, qSet)) return subset(q, all) ? 0.9 : 0.5
  if (subset(q, headSet)) return 0.3
  return 0
}

/**
 * How closely the candidate's words fit what was asked: 1 / (1 + misfit).
 * Misfit counts variant-naming extras ("pita", "frozen"), asked-for words the
 * candidate lacks (partial matches from the ladder's OR rung), and "without X"
 * when X was asked for (a conflict, 2).
 */
export function coverage(c: Candidate, ctx: ScoringContext): number {
  const asked = queryWords(ctx)
  const name = words(c.name)
  const nameSet = new Set(name)
  let extras = 0
  for (const w of asked) {
    if (!nameSet.has(w) && !DEFAULT_WORDS.has(w) && !PREP_WORDS.has(w)) extras += 1
  }
  name.forEach((w, i) => {
    if (w === 'without') {
      // "without salt" when salt was asked for is a conflict; "without skin"
      // otherwise is only slightly less default than "with skin".
      const next = name[i + 1]
      extras += next && asked.has(next) ? 2 : 0.5
      return
    }
    if (asked.has(w) || DEFAULT_WORDS.has(w) || PREP_WORDS.has(w) || /^\d/.test(w)) return
    extras += 1
  })
  // A row that names itself the generic default ("Tomatoes, red, ripe, raw, year
  // round average", "Oranges, raw, all commercial varieties") has earned its
  // qualifiers — they describe the ordinary food, not a variant of it.
  if (GENERIC_DEFAULT.test(c.name)) extras = Math.max(0, extras - 2)
  // Branded rows in the generic datasets shout: "Beverages, ZEVIA, cola",
  // "DENNY'S, french fries". Unless a brand was seen, that is a different product.
  if (!ctx.observedBrand) extras += brandShouts(c.name)
  return 1 / (1 + extras)
}

const GENERIC_DEFAULT = /\b(year round average|all (commercial )?varieties|all types)\b/i

/** Capitalised tokens in generic rows that are grades, nutrients or abbreviations, not brands. */
const NOT_BRANDS = new Set(['USDA', 'NFS', 'DHA', 'EPA', 'ARA', 'UHT', 'RTE', 'II', 'III', 'IV'])

function brandShouts(name: string): number {
  const caps = name.replace(PARENTHETICAL, ' ').match(/\b[A-Z][A-Z'&]{2,}\b/g) ?? []
  return caps.some((t) => !NOT_BRANDS.has(t)) ? 1 : 0
}

function candidatePrep(c: Candidate): Set<string> {
  if (c.prepFacet) return new Set([stem(c.prepFacet.toLowerCase())])
  return new Set(words(c.name).filter((w) => PREP_WORDS.has(w)))
}

function askedPrep(ctx: ScoringContext): string | null {
  if (ctx.prepFacet) return stem(ctx.prepFacet.toLowerCase())
  return words(ctx.canonicalFoodKey).find((w) => PREP_WORDS.has(w)) ?? null
}

/**
 * Cooking-state fit, read from the facet or the name. Null when the query says
 * nothing about preparation (the signal then drops out of the score).
 */
export function prepFit(c: Candidate, ctx: ScoringContext): number | null {
  const asked = askedPrep(ctx)
  if (!asked) return null
  const have = candidatePrep(c)
  const raw = stem('raw')
  const cooked = [...have].some((w) => COOKED_WORDS.has(w))
  if (asked === raw) return have.has(raw) && !cooked ? 1 : cooked ? 0 : 0.5
  if (have.has(raw) && !cooked) return 0
  if (have.has(asked)) return 1
  if (asked === stem('cooked')) return cooked ? 1 : 0.5
  return cooked ? 0.7 : 0.5
}

/** 1.0 on exact brand match, 0 otherwise. */
export function brandMatch(c: Candidate, ctx: ScoringContext): number {
  if (!ctx.observedBrand || !c.brand) return 0
  return normalizeText(c.brand) === normalizeText(ctx.observedBrand) ? 1 : 0
}

/**
 * 1.0 on match, 0.5 when the row has NO prep facet, 0 on explicit conflict.
 *
 * The 0.5 is the load-bearing part: an untagged row is UNKNOWN, not contradicted.
 * Scoring it as a conflict would systematically punish generic USDA rows, which
 * frequently carry no prep facet at all, in favour of over-specified branded rows.
 */
export function prepMatch(c: Candidate, ctx: ScoringContext): number {
  if (!ctx.prepFacet) return 0.5
  if (!c.prepFacet) return 0.5
  return normalizeText(c.prepFacet) === normalizeText(ctx.prepFacet) ? 1 : 0
}

/** Same three-way logic. A scoring PRIOR, never a hard filter. */
export function categoryPrior(c: Candidate, ctx: ScoringContext): number {
  if (!ctx.modelCategory || !c.category) return 0.5
  return normalizeText(c.category) === normalizeText(ctx.modelCategory) ? 1 : 0
}

/**
 * How plausible this row is at the estimated mass.
 *
 * Penalizes matching "bouillon cube" when the plate clearly holds 150 g. Uses the
 * row's own typical portion range where known, falling back to its serving size.
 */
export function portionPlausibility(c: Candidate, ctx: ScoringContext): number {
  if (ctx.estimatedGrams == null || ctx.estimatedGrams <= 0) return 0.5

  const min = c.typicalGramsMin ?? (c.servingSizeG != null ? c.servingSizeG * 0.25 : null)
  const max = c.typicalGramsMax ?? (c.servingSizeG != null ? c.servingSizeG * 4 : null)
  if (min == null || max == null) return 0.5

  if (ctx.estimatedGrams >= min && ctx.estimatedGrams <= max) return 1

  // Decay smoothly by how many multiples outside the range we landed, rather than
  // cliff-edging to zero — a row can be right even at an unusual portion.
  const distance =
    ctx.estimatedGrams < min ? min / Math.max(ctx.estimatedGrams, 0.1) : ctx.estimatedGrams / max
  return Math.max(0, 1 / distance)
}

/** Zipfian tie-break toward the more commonly logged row. */
export function popularityPrior(c: Candidate): number {
  if (c.popularityRank == null || c.popularityRank <= 0) return 0.3
  // Rank 1 -> 1.0, decaying with the log of rank.
  return 1 / (1 + Math.log10(c.popularityRank))
}

/**
 * Subtracted when serving metadata is incomplete. An incomplete row is a worse
 * candidate because its onward unit math is less trustworthy — not because it is
 * less likely to be the right food.
 */
export function basisAmbiguity(c: Candidate): number {
  let penalty = 0
  if (c.basisConfidence === 'low') penalty += 0.6
  if (c.energyKcal == null) penalty += 0.4
  if (c.completenessScore != null && c.completenessScore < 0.5) penalty += 0.3
  return Math.min(1, penalty)
}

const foundation = (c: Candidate) => (c.source === 'fdc_foundation' ? 1 : 0)

export interface ScoredCandidate extends Candidate {
  score: number
  breakdown: Record<string, number>
}

export function scoreCandidates(
  candidates: readonly Candidate[],
  ctx: ScoringContext,
): ScoredCandidate[] {
  const bm25 = normalizeBm25(candidates)

  return candidates
    .map((c) => {
      const hasPortionData =
        ctx.estimatedGrams != null && ctx.estimatedGrams > 0 &&
        (c.typicalGramsMin != null || c.typicalGramsMax != null || c.servingSizeG != null)

      // Signals that do not APPLY to this query drop out of both numerator and
      // denominator. A neutral 0.5 for "unknown" would otherwise cap every
      // unbranded, uncategorised query far below the auto-accept floor.
      const signals: Array<[keyof typeof WEIGHTS, number | null]> = [
        ['bm25', bm25.get(c.foodId) ?? 0],
        ['headMatch', headMatch(c, ctx)],
        ['coverage', coverage(c, ctx)],
        ['brandMatch', ctx.observedBrand ? brandMatch(c, ctx) : null],
        ['prepMatch', c.prepFacet && ctx.prepFacet ? prepMatch(c, ctx) : prepFit(c, ctx)],
        ['categoryPrior', ctx.modelCategory && c.category ? categoryPrior(c, ctx) : null],
        ['portionPlausibility', hasPortionData ? portionPlausibility(c, ctx) : null],
      ]

      let num = 0
      let den = 0
      const breakdown: Record<string, number> = {}
      for (const [k, v] of signals) {
        if (v == null) continue
        breakdown[k] = v
        num += WEIGHTS[k] * v
        den += WEIGHTS[k]
      }
      const penalty = basisAmbiguity(c)
      breakdown['basisAmbiguity'] = penalty

      const score = (den > 0 ? num / den : 0) - WEIGHTS.basisAmbiguityPenalty * penalty
      return { ...c, score: Math.max(0, Math.min(1, score)), breakdown }
    })
    // Ties only: USDA analyses Foundation rows because they are commonly eaten,
    // so among equally-fitting variants cow's whole milk leads sheep's milk.
    .sort((a, b) => b.score - a.score || foundation(b) - foundation(a))
}

/**
 * The same food listed twice — Foundation and SR Legacy both carry "Broccoli,
 * raw" — is one choice, not two. Keep the better-scored copy, so the auto-accept
 * gap is measured against the next DIFFERENT food rather than its own twin.
 * Different brands never collapse: two SKUs are two products.
 */
export function collapseDuplicates(scored: readonly ScoredCandidate[]): ScoredCandidate[] {
  const kept: ScoredCandidate[] = []
  for (const c of scored) {
    // Same name and brand = same food, even when the datasets measured it a few
    // kcal apart (Foundation's broccoli is 39, SR Legacy's 34): nobody can choose
    // between them meaningfully, and the first (better-scored) one wins.
    const key = `${words(c.name).join(' ')}|${c.brand ?? ''}`
    if (!kept.some((k) => `${words(k.name).join(' ')}|${k.brand ?? ''}` === key)) kept.push(c)
  }
  return kept
}


export type ResolutionOutcome =
  | { kind: 'auto_accept'; match: ScoredCandidate }
  | { kind: 'disambiguate'; candidates: ScoredCandidate[] }
  | { kind: 'miss'; candidates?: ScoredCandidate[] }

/** Apply the two-part auto-accept rule. */
export function decideOutcome(scored: readonly ScoredCandidate[]): ResolutionOutcome {
  if (scored.length === 0) return { kind: 'miss' }

  const top = scored[0]
  if (!top) return { kind: 'miss' }
  const second = scored[1]
  const gap = second ? top.score - second.score : Number.POSITIVE_INFINITY

  if (top.score >= AUTO_ACCEPT.minScore && gap >= AUTO_ACCEPT.minGap) {
    return { kind: 'auto_accept', match: top }
  }

  if (top.score < MISS_BELOW) return { kind: 'miss', candidates: scored.slice(0, 5) }

  return { kind: 'disambiguate', candidates: scored.slice(0, 5) }
}
