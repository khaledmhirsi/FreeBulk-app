/**
 * A photo states nothing. `stated_amount` means the USER said how much, and it
 * outranks every estimate with a near-zero band, so it must never come from a
 * model reading "200 g" off a package. The prompt says so; this makes it true
 * whatever the model does. Applied to every payload whose amounts the user did
 * not put into words (a plain photo scan). Pure: no React Native imports.
 */
export function dropStatedAmounts(raw: unknown): unknown {
  const items = (raw as { items?: unknown } | null)?.items
  if (!Array.isArray(items)) return raw
  return {
    ...(raw as object),
    items: items.map((item: unknown) => (item && typeof item === 'object' ? { ...item, stated_amount: null } : item)),
  }
}

type StatedUnit = 'g' | 'ml' | 'count' | 'cup' | 'tbsp' | 'tsp' | 'can' | 'scoop' | 'handful'

/** Unit words, as [stated unit, factor to it]. Only the exact conversions the prompt allows. */
const UNIT_WORDS: Record<string, [StatedUnit, number]> = {}
const unit = (u: StatedUnit, factor: number, ...words: string[]) => {
  for (const w of words) UNIT_WORDS[w] = [u, factor]
}
unit('g', 1, 'g', 'gr', 'gram', 'grams', 'gramme', 'grammes')
unit('g', 1000, 'kg', 'kgs', 'kilo', 'kilos', 'kilogram', 'kilograms')
unit('g', 28.35, 'oz', 'ounce', 'ounces')
unit('g', 453.6, 'lb', 'lbs', 'pound', 'pounds')
unit('ml', 1, 'ml', 'milliliter', 'milliliters', 'millilitre', 'millilitres')
unit('ml', 1000, 'l', 'liter', 'liters', 'litre', 'litres')
unit('ml', 29.57, 'floz') // "fl oz", joined below
unit('cup', 1, 'cup', 'cups')
unit('tbsp', 1, 'tbsp', 'tbsps', 'tbs', 'tablespoon', 'tablespoons')
unit('tsp', 1, 'tsp', 'tsps', 'teaspoon', 'teaspoons')
unit('can', 1, 'can', 'cans', 'tin', 'tins')
unit('scoop', 1, 'scoop', 'scoops')
unit('handful', 1, 'handful', 'handfuls')

/** Amounts in words, shared with the offline Describe parser. */
export const NUMBER_WORDS: Record<string, number> = {
  a: 1, an: 1, one: 1, half: 0.5, quarter: 0.25, two: 2, three: 3, four: 4, five: 5, six: 6,
  seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, dozen: 12,
}
/** A number word before one of these starts a food's name ("seven layer dip"): not a count. */
export const NAME_AFTER_NUMBER = 'layers?|grains?|spices?|beans?|cheeses?|seeds?|pounders?|stars?'
const NAME_NEXT = new RegExp(String.raw`^(?:${NAME_AFTER_NUMBER})$`)
export const VULGAR: Record<string, string> = { '½': ' 1/2', '¼': ' 1/4', '¾': ' 3/4', '⅓': ' 1/3', '⅔': ' 2/3' }

export function parseNumber(t: string): number | null {
  if (t in NUMBER_WORDS) return NUMBER_WORDS[t]!
  const frac = /^(\d+)\s*\/\s*(\d+)$/.exec(t)
  if (frac) return Number(frac[2]) > 0 ? Number(frac[1]) / Number(frac[2]) : null
  if (!/^\d/.test(t)) return null
  // "1,000" is a thousands separator; any other comma is a decimal comma ("1,5").
  const n = Number(/^\d{1,3}(,\d{3})+$/.test(t) ? t.replace(/,/g, '') : t.replace(',', '.'))
  return Number.isFinite(n) ? n : null
}

/** Every amount written in the text, with the first unit word after it (null: a bare count). */
function writtenAmounts(text: string): { n: number; unit: [StatedUnit, number] | null }[] {
  const norm = text.toLowerCase().replace(/[½¼¾⅓⅔]/g, (c) => VULGAR[c]!).replace(/\bfl\.?\s*oz\b/g, 'floz')
  const tokens = norm.match(/\d+(?:[.,]\d+)?(?:\s*\/\s*\d+)?|[a-z]+/g) ?? []
  const out: { n: number; unit: [StatedUnit, number] | null }[] = []
  for (let i = 0; i < tokens.length; i++) {
    let n = parseNumber(tokens[i]!)
    if (n == null) continue
    if (!/^\d/.test(tokens[i]!) && NAME_NEXT.test(tokens[i + 1] ?? '')) continue
    // "a half cup", "half a tablespoon": one amount, not two.
    if ((tokens[i] === 'a' || tokens[i] === 'an') && tokens[i + 1] === 'half') continue
    let j = i + 1
    if (tokens[i] === 'half' && (tokens[j] === 'a' || tokens[j] === 'an')) j++
    // "half a dozen" is six.
    if (tokens[i] === 'half' && tokens[j] === 'dozen') n *= NUMBER_WORDS[tokens[j++]!]!
    // Mixed number: "1 1/2".
    if (/^\d+$/.test(tokens[i]!) && tokens[j]?.includes('/')) n += parseNumber(tokens[j++]!) ?? 0
    let found: [StatedUnit, number] | null = null
    for (let k = j; k < Math.min(j + 3, tokens.length) && parseNumber(tokens[k]!) == null; k++) {
      if (tokens[k]! in UNIT_WORDS) {
        found = UNIT_WORDS[tokens[k]!]!
        break
      }
    }
    out.push({ n, unit: found })
    i = j - 1
  }
  return out
}

/** Does the user's text contain this amount, in this unit or one exactly convertible to it? */
export function statedIn(stated: { value: number; unit: string }, text: string): boolean {
  return writtenAmounts(text).some(({ n, unit: u }) => {
    if (stated.unit === 'count' ? u !== null : u?.[0] !== stated.unit) return false
    const expected = n * (u?.[1] ?? 1)
    return Math.abs(stated.value - expected) <= Math.max(0.01 * expected, 0.01)
  })
}

/** "200 g chicken, a cup of rice and two eggs" → one phrase per food. A comma between digits ("1,5") is a number. */
export const NUMBER_SAFE_COMMA = String.raw`(?<!\d),|,(?!\d)`
const PHRASE_BREAK = new RegExp(String.raw`${NUMBER_SAFE_COMMA}|;|\n|\+|&|\band\b|\bplus\b`)
const NAME_FILLER = new Set(['and', 'with', 'the'])
const sameWord = (a: string, b: string) => a === b || a === `${b}s` || b === `${a}s` || a === `${b}es` || b === `${a}es`

const nameWordsOf = (name: string): string[] => (name.toLowerCase().match(/[a-z]+/g) ?? []).filter((w) => w.length >= 3 && !NAME_FILLER.has(w))

/** Whether the user's text names this food: shares a word of three letters or more with its name. */
export function namesFood(name: string, text: string): boolean {
  const words = text.toLowerCase().match(/[a-z]+/g) ?? []
  return nameWordsOf(name).some((n) => words.some((w) => sameWord(w, n)))
}

/** A phrase of the user's text that names this food (shares a word with it) and contains the amount. */
function statedFor(stated: { value: number; unit: string }, name: string, text: string): boolean {
  return text
    .toLowerCase()
    .split(PHRASE_BREAK)
    .some((phrase) => namesFood(name, phrase) && statedIn(stated, phrase))
}

/**
 * Keep a model-set `stated_amount` only when the user's own words for this scan
 * (the description, or the fix instruction) contain it in the same phrase as a
 * word of that item's name; drop the rest, so an amount the user never typed (or
 * typed for another food) goes through the normal ladder with a normal band.
 * Conservative: anything the reader cannot match is dropped. Empty text drops all.
 */
export function keepStatedAmountsIn(raw: unknown, userText: string): unknown {
  const items = (raw as { items?: unknown } | null)?.items
  if (!Array.isArray(items)) return raw
  return {
    ...(raw as object),
    items: items.map((item: unknown) => {
      if (!item || typeof item !== 'object') return item
      const { stated_amount: s, name } = item as { stated_amount?: { value?: unknown; unit?: unknown } | null; name?: unknown }
      const keep =
        s != null &&
        typeof s.value === 'number' &&
        typeof s.unit === 'string' &&
        typeof name === 'string' &&
        statedFor({ value: s.value, unit: s.unit }, name, userText)
      return keep ? item : { ...item, stated_amount: null }
    }),
  }
}
