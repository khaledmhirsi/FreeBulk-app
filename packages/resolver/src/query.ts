/**
 * Query construction for FTS5.
 *
 * SPEC-accuracy-engine.md §5.4. Two things this module deliberately does NOT do,
 * because FTS5 already does them better:
 *
 *   PLURALS AND INFLECTION -> the porter tokenizer, not app code. It is applied
 *   identically to indexed content and to the query, so over-stemming
 *   (sauce -> sauc) is irrelevant: it only has to be internally consistent, which
 *   it is by construction.
 *
 *   WORD ORDER -> needs no handling at all. FTS5 ANDs bareword tokens regardless
 *   of order, so `chicken breast grilled` matches "Chicken, broilers or fryers,
 *   breast, meat only, cooked, grilled". USDA's comma-reversed attribute-heavy
 *   naming works naturally with unordered token matching, and no comma-permutation
 *   logic is needed anywhere.
 *
 * This is the concrete reason the system prompt insists on generic-noun-first
 * USDA-style keys: the query and the corpus share an idiom, and BM25 rewards that.
 */

/** FTS5 syntax characters that must never reach the matcher unescaped. */
const FTS_SPECIAL = /["()*:^-]/g

/**
 * Turn a canonical food key into an FTS5 MATCH expression.
 *
 * Every token is double-quoted, which makes it a literal bareword rather than a
 * potential operator. Without this, a food key containing `OR` or `NOT` — or a
 * user typing `chicken - breast` in the search box — silently becomes a different
 * query, and a stray unbalanced quote is a runtime error rather than zero results.
 */
export function toMatchExpression(text: string): string | null {
  const tokens = text
    .toLowerCase()
    .replace(FTS_SPECIAL, ' ')
    .split(/[\s,]+/)
    .map((t) => t.trim())
    .filter((t) => t.length > 0)

  if (tokens.length === 0) return null
  return tokens.map((t) => `"${t}"`).join(' ')
}

/**
 * A progressively broader ladder of MATCH expressions.
 *
 * The full AND query is precise but brittle: one token absent from the corpus
 * returns zero rows even when the rest matched perfectly. Rather than jumping
 * straight to the miss path, drop the least-informative tokens and retry.
 * Recorded per attempt so the zero-hit rate can be instrumented honestly — §5.5
 * sets a concrete upgrade trigger at ~5% zero-hit, which only means something if
 * the measurement counts real misses rather than first-attempt misses.
 */
/**
 * Everyday words USDA spells differently. Only one-word swaps, only where the
 * everyday word never appears in USDA's own text, and only where the swap cannot
 * change the food: "bun" is filed as "Rolls, hamburger or hotdog". (zucchini,
 * cilantro, scallions are NOT here — USDA names them, and mapping them to
 * squash / coriander / onions picks winter squash, seeds, and plain onions.)
 * The scorer canonicalises the same pairs, so both sides agree.
 */
export const QUERY_SYNONYMS: Readonly<Record<string, readonly string[]>> = {
  bun: ['roll'],
  buns: ['rolls'],
  coke: ['cola'],
  yoghurt: ['yogurt'],
  oatmeal: ['oats'],
  ketchup: ['catsup'],
}

function term(t: string): string {
  const alts = QUERY_SYNONYMS[t]
  return alts ? `("${t}" OR ${alts.map((a) => `"${a}"`).join(' OR ')})` : `"${t}"`
}

/**
 * Implicit AND between bare phrases is fine (`"a" "b"`), but FTS5 rejects it
 * after a parenthesised group — `("bun" OR "roll") "hamburger"` is a syntax
 * error, which the resolver swallows as an empty rung. Spell AND out then.
 */
function both(terms: string[]): string {
  return terms.join(terms.some((t) => t.startsWith('(')) ? ' AND ' : ' ')
}

const ladderTokens = (text: string): string[] =>
  text.toLowerCase().replace(FTS_SPECIAL, ' ').split(/[\s,]+/).filter(Boolean)

/**
 * Whether ladder rung `step` still holds the food's whole name: every word
 * before the first comma. "chicken breast, sousvide" without "sousvide" is still
 * chicken breast; "egg wrap" without "wrap" is an ingredient of the dish.
 */
export function rungKeepsName(canonicalFoodKey: string, step: number): boolean {
  if (step === 0) return true
  const kept = ladderTokens(canonicalFoodKey).length - step
  return kept >= Math.max(1, ladderTokens(canonicalFoodKey.split(',')[0] ?? '').length)
}

export function matchLadder(canonicalFoodKey: string): string[] {
  const tokens = ladderTokens(canonicalFoodKey)

  if (tokens.length === 0) return []

  const ladder: string[] = []
  const all = both(tokens.map(term))
  ladder.push(all)

  // Drop trailing modifiers first — in USDA-style keys the head noun leads, so
  // "chicken breast, grilled" degrades to "chicken breast" rather than "grilled".
  for (let keep = tokens.length - 1; keep >= 1; keep--) {
    const expr = both(tokens.slice(0, keep).map(term))
    if (!ladder.includes(expr)) ladder.push(expr)
  }

  // Last resort: OR the tokens so a partial match still surfaces candidates for
  // the disambiguation sheet.
  if (tokens.length > 1) {
    ladder.push(tokens.map(term).join(' OR '))
  }

  return ladder
}

/** Trigram query for the typo-tolerant shadow index. Needs >= 3 characters. */
export function toTrigramExpression(text: string): string | null {
  const cleaned = text.toLowerCase().replace(FTS_SPECIAL, ' ').trim()
  return cleaned.length >= 3 ? `"${cleaned}"` : null
}
