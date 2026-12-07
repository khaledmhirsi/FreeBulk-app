import { SCHEMA_VERSION, type Item, type NutrientRow100g, type StatedAmount, type VisionPayload } from '@nutai/core-schema'
import type { ScanResult } from '@nutai/pipeline'
import { NAME_AFTER_NUMBER, NUMBER_SAFE_COMMA, NUMBER_WORDS, parseNumber, VULGAR } from './stated-core'

/**
 * Describe a meal in words: the offline parser, and what a described result
 * needs before it reaches the review screen. ZERO React Native imports.
 *
 * The parser reads the one simple shape people type when they already know
 * their food: "<amount> <unit> <food>, <amount> <unit> <food>". It emits the
 * same VisionPayload a model would, so the phrases go through the same
 * resolver, gram engine, clamp and bands as every other scan. It identifies
 * nothing itself: a name the database cannot place with confidence becomes a
 * row the user has to choose a food for (see `finishDescribed`).
 */

/** Measures with no exact weight: only the food's own portion rows can turn them into grams. */
export type Household = 'scoop' | 'can' | 'handful'

/** Unit spellings → the schema's unit and the factor into it. Exact conversions only. */
const UNITS: Array<[RegExp, StatedAmount['unit'] | Household, number]> = [
  [/^fl\.?\s*oz$/, 'ml', 29.57],
  [/^(g|grams?)$/, 'g', 1],
  [/^(kg|kilos?|kilograms?)$/, 'g', 1000],
  [/^(oz|ounces?)$/, 'g', 28.35],
  [/^(lbs?|pounds?)$/, 'g', 453.6],
  [/^ml$/, 'ml', 1],
  [/^(l|liters?|litres?)$/, 'ml', 1000],
  [/^cups?$/, 'cup', 1],
  [/^(tbsps?|tablespoons?)$/, 'tbsp', 1],
  [/^(tsps?|teaspoons?)$/, 'tsp', 1],
  // "2 slices of bread" is a count of the food's own unit.
  [/^(slices?|pieces?)$/, 'count', 1],
  [/^scoops?$/, 'scoop', 1],
  [/^(cans?|tins?)$/, 'can', 1],
  [/^handfuls?$/, 'handful', 1],
]
const UNIT =
  'fl\\.?\\s*oz|g|grams?|kg|kilos?|kilograms?|oz|ounces?|lbs?|pounds?|ml|l|liters?|litres?|cups?|tbsps?|tablespoons?|tsps?|teaspoons?|slices?|pieces?|scoops?|cans?|tins?|handfuls?'
/** "200", "1.5", "1,5", "1,000", "1/2", and dictation's "1 1/2". */
const DIGITS = String.raw`\d+(?:[.,]\d+)?(?:\s+\d+\s*\/\s*\d+|\s*\/\s*\d+)?`
/** "a half", "half an", "half a dozen", "a dozen", or one number word; never one that starts a name ("seven layer dip"). */
const FRACTION_WORDS = ['half', 'quarter', 'dozen']
const WORDS = String.raw`(?:${[
  String.raw`(?:an?\s+)?(?:${FRACTION_WORDS.join('|')})(?:\s+an?\b)?(?:\s+dozen\b)?`,
  ...Object.keys(NUMBER_WORDS).filter((w) => !FRACTION_WORDS.includes(w)).sort((a, b) => b.length - a.length),
].join('|')})(?!\s+(?:${NAME_AFTER_NUMBER})\b)`
/** "200g" alone after a comma: the amount of the food before it. */
const ONLY_AMOUNT = new RegExp(String.raw`^(?:${DIGITS})\s*(?:${UNIT})\.?$`)

/** "200 g chicken", "a cup of rice", "2 eggs", "half an avocado". */
const LEADING = new RegExp(
  String.raw`^(?:(${DIGITS})|(${WORDS})\b)\s*(?:(${UNIT})\b\.?)?\s*(?:of\s+)?(.*)$`,
)
/** "chicken breast 200g". Only with a unit: "7 up" and "cod 2" are not amounts. */
const TRAILING = new RegExp(String.raw`^(.+?)\s+(${DIGITS})\s*(${UNIT})\.?$`)
/** An amount in words that is not an amount: the portion ladder handles these. */
const VAGUE = /^(?:some|a few|a couple of|(?:an?|one)\s+(?:(?:big|small|large)\s+)?(?:bit|little|bowl|plate|glass|mug|serving|portion|side|bottle)\s+of)\s+/
/** "a big steak": a size, not a stated count. The portion ladder sizes it, with its wide band. */
const SIZED = new RegExp(String.raw`^(?:an?|one)\s+(big|large|huge|small|little)\s+(?!(?:${UNIT})\b)(.+)$`)
const LEAD_IN = /^(?:(?:i|we)\s+)?(?:just\s+)?(?:had|ate|drank)\s+/
/**
 * Dictation often drops the commas: "200 g chicken a cup of rice". Inside a
 * phrase that opens with an amount, the next amount opens the next phrase.
 */
const OPENS_WITH_AMOUNT = new RegExp(String.raw`^(?:\d|(?:${WORDS})\s)`)
// Not after "a" or "half": "a half cup" and "half a cup" are one amount.
// Nor before an amount that ends the phrase: "a big steak 300g" is one food.
const NEXT_AMOUNT = new RegExp(String.raw`\s+(?=\d)(?!\d+\s*\/)(?!(?:${DIGITS})\s*(?:${UNIT})\.?$)|(?<!\b(?:an?|half))\s+(?=(?:${WORDS})\s+(?:${UNIT})\b)`)

function toNumber(digits: string): number {
  // "1 1/2" is one and a half: sum the whole part and the fraction.
  return digits.split(/\s+(?=\d+\s*\/)/).reduce((sum, part) => sum + (parseNumber(part.trim()) ?? 0), 0)
}

/** "a dozen" is 12, "half an" is 0.5, "half a dozen" is 6, a bare "a" is 1. */
function wordsToNumber(words: string): number {
  const ws = words.split(/\s+/).filter((x) => x !== 'a' && x !== 'an')
  return ws.length ? ws.reduce((n, w) => n * (NUMBER_WORDS[w] ?? 0), 1) : 1
}

type Amount = Pick<DescribedPhrase, 'amount' | 'measure'>

function stated(value: number, unit: string | undefined): Amount | null {
  if (!(value > 0)) return null
  if (!unit) return { amount: { value, unit: 'count' } }
  const hit = UNITS.find(([rx]) => rx.test(unit))
  if (!hit) return null
  const [, u, factor] = hit
  if (u === 'scoop' || u === 'can' || u === 'handful') return { amount: null, measure: { unit: u, value } }
  return { amount: { value: Math.round(value * factor * 100) / 100, unit: u } }
}

export interface DescribedPhrase {
  /** The food words, as typed. */
  food: string
  /** Null when no amount was stated ("some rice"), or it was a household measure. */
  amount: StatedAmount | null
  /** "a big steak": a size the portion ladder reads, never a stated amount. */
  size?: 'small' | 'large'
  /** "1 scoop", "a can": a count of a measure with no exact weight. */
  measure?: { unit: Household; value: number }
}

function parsePhrase(raw: string): DescribedPhrase | null {
  const phrase = raw.trim().replace(/[.!]+$/, '').trim()
  if (!phrase) return null

  // A stated trailing amount wins: "a big steak 300g" is 300 g of steak.
  const trail = TRAILING.exec(phrase)
  if (trail) {
    const amount = stated(toNumber(trail[2]!), trail[3])
    if (amount) return { food: parsePhrase(trail[1]!)?.food ?? trail[1]!.trim(), ...amount }
  }

  const vague = phrase.replace(VAGUE, '')
  if (vague !== phrase) return { food: vague.trim() || phrase, amount: null }

  const sized = SIZED.exec(phrase)
  if (sized) return { food: sized[2]!.trim(), amount: null, size: /small|little/.test(sized[1]!) ? 'small' : 'large' }

  const lead = LEADING.exec(phrase)
  if (lead?.[4]?.trim()) {
    const value = lead[1] ? toNumber(lead[1]) : wordsToNumber(lead[2]!)
    const amount = stated(value, lead[3])
    if (amount) return { food: lead[4].trim(), ...amount }
  }
  // Nothing we can read as an amount. The whole phrase is the food.
  return { food: phrase, amount: null }
}

/**
 * Dishes whose name has "and" in it. One food each, never split.
 * shortcut: a fixed list; a dish missing here splits into two rows the user can
 * see and delete. Upgrade to a resolver check if that turns out to be common.
 */
const DISHES = /\b(?:mac(?:aroni)? and cheese|rice and beans|beans and rice|fish and chips|peanut butter and jelly|pb and j|ham and cheese|bread and butter|sweet and sour|salt and vinegar|surf and turf|franks and beans|pork and beans|biscuits and gravy|spaghetti and meatballs)\b/g

/** The AI path's comma rule (a comma between digits is a number); never "&" ("m&ms", "ben & jerry's"). */
const BREAK = new RegExp(String.raw`${NUMBER_SAFE_COMMA}|[;\n+]|\b(?:and|with|plus)\b`)

/** Split on commas, semicolons, new lines, "+", "and", "plus", "with", except inside a dish name. */
export function splitDescription(text: string): DescribedPhrase[] {
  return text
    .toLowerCase()
    .replace(/[½¼¾⅓⅔]/g, (c) => VULGAR[c]!)
    .replace(DISHES, (dish) => dish.replace(/ and /g, ' ~ '))
    .split(BREAK)
    .map((chunk) => chunk.trim().replace(LEAD_IN, '').replace(/ ~ /g, ' and '))
    .reduce<string[]>((chunks, chunk) => {
      const last = chunks.length - 1
      if (last >= 0 && ONLY_AMOUNT.test(chunk) && parsePhrase(chunks[last]!)?.amount == null) chunks[last] = `${chunks[last]} ${chunk}`
      else chunks.push(chunk)
      return chunks
    }, [])
    .flatMap((chunk) => (OPENS_WITH_AMOUNT.test(chunk) ? chunk.split(NEXT_AMOUNT) : [chunk]))
    .map(parsePhrase)
    .filter((p): p is DescribedPhrase => p != null)
}

/** Row assumption: the food's form or cooking state is the parser's default, named on the row. */
export const DEFAULT_FORM = 'describe_default_form'
/** Row assumption, added after the pipeline: a count, can or handful the food's portion rows could not weigh. */
export const AMOUNT_TO_CONFIRM = 'describe_amount_to_confirm'

/** A scoop of protein powder, when the food has no scoop row of its own. Shown on the row. */
const SCOOP_G = 30
/** That default as written on the row, taken back off when the food's own scoop row weighed it. */
const SCOOP_DEFAULT_NOTE = /, about \d+ g: check your tub/

/**
 * What the model does on the photo path, done by hand for the foods lifters
 * type most: a bare name becomes the USDA-style key of the form people mostly
 * eat, and the row says which form was assumed. Without the form, "milk" ties
 * sheep, human and powdered milk, and the user is made to pick every time.
 * Rows each key lands on are pinned in describe-golden.test.ts.
 *
 *   key   the food and its form, generic noun first
 *   prep  the default cooking state, replaced by one the user typed
 *   note  the defaults to name on the row besides the cooking state
 */
const STAPLES: Array<{ names: string[]; key: string; prep?: string; note: string; hidePrep?: boolean }> = [
  { names: ['chicken breast', 'chicken breasts'], key: 'chicken breast', prep: 'roasted', note: '' },
  { names: ['egg', 'eggs'], key: 'egg, whole', prep: 'raw', note: 'whole', hidePrep: true },
  { names: ['milk'], key: 'milk, whole', note: 'whole' },
  { names: ['rice'], key: 'rice, white', prep: 'cooked', note: 'white' },
  { names: ['greek yogurt', 'greek yoghurt'], key: 'yogurt, greek, plain, nonfat', note: 'plain, nonfat' },
  { names: ['whey', 'whey protein', 'protein powder', 'whey protein powder', 'protein'], key: 'protein powder whey based', note: '' },
  { names: ['peanut butter'], key: 'peanut butter, smooth', note: 'smooth' },
  { names: ['bread'], key: 'bread, white', note: 'white' },
  { names: ['tuna'], key: 'tuna, light, canned in water', note: 'canned in water' },
  {
    names: ['ground beef', 'beef mince', 'minced beef', 'mince', 'hamburger meat'],
    key: 'ground beef, 85% lean, crumbles',
    prep: 'cooked',
    note: '85% lean',
  },
  { names: ['salmon'], key: 'salmon, atlantic, farmed', prep: 'cooked', note: 'Atlantic, farmed' },
  { names: ['potato', 'potatoes'], key: 'potato, flesh and skin, without salt', prep: 'baked', note: 'with skin' },
  { names: ['sweet potato', 'sweet potatoes'], key: 'sweet potato, baked in skin, flesh, without salt', prep: 'baked', note: '' },
  { names: ['pasta'], key: 'pasta, enriched, without added salt', prep: 'cooked', note: '' },
  { names: ['cottage cheese'], key: 'cheese, cottage, creamed, large or small curd', note: 'full fat' },
  { names: ['almonds', 'almond'], key: 'almonds', note: '' },
  { names: ['steak'], key: 'beef, top sirloin, steak, lean only, all grades', prep: 'broiled', note: 'sirloin' },
  // "toast" alone ties toasted sunflower and sesame seeds; it means toasted bread.
  { names: ['toast', 'white toast'], key: 'toast, white bread', note: 'white bread' },
  { names: ['whole wheat toast', 'wholewheat toast', 'wholemeal toast', 'whole grain toast', 'brown toast'], key: 'whole wheat toast', note: '' },
  { names: ['bagel', 'bagels'], key: 'bagels, plain', note: 'plain' },
  { names: ['tortilla', 'tortillas', 'flour tortilla', 'flour tortillas'], key: 'tortillas, flour', note: 'flour' },
  { names: ['wrap', 'wraps'], key: 'tortillas, flour', note: 'flour tortilla' },
  { names: ['pita', 'pitas', 'pitta', 'pita bread', 'pitta bread'], key: 'bread, pita', note: 'white' },
  { names: ['yogurt', 'yoghurt', 'plain yogurt', 'plain yoghurt'], key: 'yogurt, plain, low fat', note: 'plain, low fat' },
  { names: ['chips', 'crisps', 'potato chips'], key: 'potato chips, plain', note: 'potato, salted' },
  { names: ['fries', 'french fries'], key: 'fast foods, potato, french fried', note: 'fast food' },
  { names: ['coffee', 'coffees', 'black coffee', 'black coffees'], key: 'coffee', note: 'black, brewed' },
]
const PREPS = /^(raw|cooked|boiled|hard[- ]boiled|grilled|baked|fried|roasted|steamed|scrambled|poached|broiled)$/
const SIZE_WORDS = /^(small|medium|large|big|extra large|jumbo)$/

/** The staple a typed name means, with the cooking state the user typed, if any. */
function staple(food: string): { key: string; disclosed: string; staple: boolean } | null {
  const words = food.split(/\s+/).filter((w) => !SIZE_WORDS.test(w))
  const typedPrep = words.find((w) => PREPS.test(w))
  const name = words.filter((w) => w !== typedPrep).join(' ')
  const s = STAPLES.find((e) => e.names.includes(name))
  if (!s) return null
  const prep = typedPrep?.replace(/^hard[- ]/, '') ?? s.prep
  const shownPrep = typedPrep || s.hidePrep || !s.prep ? '' : s.prep === 'raw' ? 'raw' : 'cooked'
  return { key: prep ? `${s.key}, ${prep}` : s.key, disclosed: [s.note, shownPrep].filter(Boolean).join(', '), staple: true }
}

function itemFor(p: DescribedPhrase): Item {
  const count = p.amount?.unit === 'count' ? p.amount.value : null
  const typed = p.food.charAt(0).toUpperCase() + p.food.slice(1)
  const known = staple(p.food) ?? (p.food === 'mac and cheese' ? { key: 'macaroni and cheese', disclosed: '', staple: false } : null)
  const scoops = p.measure?.unit === 'scoop' ? p.measure.value : null
  const measure = p.measure
    ? scoops != null
      ? `${scoops} scoop${scoops === 1 ? '' : 's'}, about ${SCOOP_G * scoops} g: check your tub`
      : `${p.measure.value} ${p.measure.unit}${p.measure.value === 1 ? '' : 's'}`
    : ''
  const notes = [known?.disclosed, measure].filter(Boolean).join(', ')
  return {
    name: notes ? `${typed} (${notes})` : typed,
    brand: null,
    canonical_food_key: known?.key ?? p.food,
    food_form: count != null || p.size ? 'discrete' : 'piled',
    // A measure is never a count of the food: one can of tuna is not one tuna.
    qualitative_size: count != null ? `count:${count}` : p.measure ? `count:${p.measure.value}` : (p.size ?? 'medium'),
    weight_basis: 'as_served',
    // No model, so no model numbers, except the one stated default above: a
    // scoop. It goes in as the lowest-trust guess, so its band stays wide.
    model_gram_estimate: scoops != null ? SCOOP_G * scoops : null,
    // A can, scoop or handful goes through as stated: the gram engine weighs
    // it with the matched food's own portion row, when the food has one.
    stated_amount: p.amount ?? p.measure ?? null,
    identification_confidence: 0.5,
    portion_confidence: 0.5,
    uncertainty_reason: 'none',
    visible_reference_objects: [],
    container: null,
    cooking_method_cues: ['none_visible'],
    is_beverage: false,
    beverage_category: null,
    legible_label_text: null,
    stated_assumptions: known?.staple ? [DEFAULT_FORM] : [],
    clarifying_questions: [],
    fallback_macros_at_estimate: { calories_kcal: 0, protein_g: 0, carbs_g: 0, fat_g: 0, fiber_g: null, sodium_mg: null },
  }
}

/** The payload for a typed description, or null when it names no food at all. */
export function parseDescription(text: string): VisionPayload | null {
  const items = splitDescription(text).map(itemFor)
  if (items.length === 0) return null
  return {
    schema_version: SCHEMA_VERSION,
    is_food: true,
    refusal_reason: null,
    items,
    meal_overall: { identification_confidence: 0.5, portion_confidence: 0.5, assumptions: [], clarifying_questions: [] },
  }
}

const NO_NUTRIENTS: NutrientRow100g = { kcal: 0, protein_g: 0, fat_g: 0, carbs_g: 0, fiber_g: null, sugar_g: null, sodium_mg: null }

/**
 * A row whose food nobody has chosen yet: no database row behind it and no
 * model either. It carries no nutrition and must not be logged as it stands.
 */
export function needsPick(row: { sourceFoodId: string | null; origin: string }): boolean {
  return row.sourceFoodId == null && row.origin === 'db_search'
}

/**
 * A row whose amount nobody has stated in grams yet ("a can of tuna" with no
 * can weight in the database). It sits at 0 g until the user types a weight.
 */
export function needsAmount(row: { grams: number; assumptions: ReadonlyArray<{ type: string }> }): boolean {
  return row.grams <= 0 && row.assumptions.some((a) => a.type === AMOUNT_TO_CONFIRM)
}

/**
 * What a described meal needs after the pipeline.
 *
 * 1. The engine and prompt version, recorded on the meal like any scan.
 * 2. (A stated weight's band, which drops the whole portion share, is set by
 *    @nutai/pipeline through `estimatedPathway`.)
 * 3. "Did you eat all of it?" is a question about a plate in a photo. Someone
 *    who typed what they ate has answered it.
 * 4. Offline only: the resolver's provisional pick for an ambiguous name is a
 *    guess with nothing behind it. Such a row keeps its weight and its
 *    candidates but no food and no numbers until the user picks. Not so for a
 *    staple typed bare: its top row is the named default ("Milk (whole)"), with
 *    the alternatives one tap away.
 * 5. A count, can or handful that the food's own portion rows could not weigh
 *    has no weight anyone stated: 0 g until the user enters one, never the
 *    150 g fallback. Where the food has the row ("can" of tuna), it is used.
 */
export function finishDescribed(
  result: ScanResult,
  opts: { engineId: string; promptVersion: string | null; requirePicks: boolean },
): ScanResult {
  const items = result.items.map((i) => {
    const has = (type: string) => i.row.assumptions.some((a) => a.type === type)
    const defaulted = i.resolution === 'disambiguate' && has(DEFAULT_FORM)
    const unpicked =
      opts.requirePicks && i.resolution !== 'auto_accept' && !defaulted && i.row.origin !== 'assumption_filler'
    const unit = i.bandInput?.item.stated_amount?.unit
    // 'discrete_count' means the food's own portion row weighed it. A scoop
    // without one keeps its marked ~30 g default; a count, can or handful has
    // no default, so it waits at 0 g.
    const weighed = i.row.gramPathway === 'discrete_count'
    const unweighed = (unit === 'count' || unit === 'can' || unit === 'handful') && !weighed
    const row = unweighed
      ? { ...i.row, grams: 0, assumptions: [...i.row.assumptions, { type: AMOUNT_TO_CONFIRM, userConfirmed: false }] }
      : unit === 'scoop' && weighed
        ? { ...i.row, displayName: i.row.displayName.replace(SCOOP_DEFAULT_NOTE, '') }
        : i.row
    return {
      ...i,
      row: unpicked
        ? { ...row, sourceFoodId: null, nutrientSnapshot: NO_NUTRIENTS, origin: 'db_search' as const, isEstimate: false }
        : row,
    }
  })
  return {
    ...result,
    items,
    questions: result.questions.filter((q) => q.question.id !== 'portion_eaten'),
    meal: { ...result.meal, engineId: opts.engineId, promptVersion: opts.promptVersion, ingredients: items.map((i) => i.row) },
  }
}
