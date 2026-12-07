import { DEFAULT_PROTEIN_MEALS, kcalReached, perMealProteinG, proteinLeft as wholeProteinLeft, proteinReached } from '@nutai/goals'

/**
 * "What should I eat next to hit my numbers?"
 *
 * Pure and deterministic: no database, no clock, no React Native. Everything it
 * says is arithmetic on the numbers it was handed, so a suggestion can always be
 * traced to today's remaining macros and a candidate's own macros.
 */

export type GoalType = 'lose' | 'maintain' | 'gain'

export interface Macros {
  kcal: number
  protein_g: number
  carbs_g: number
  fat_g: number
}

export interface Candidate {
  /** Unique across sources, e.g. `saved:3`, `recent:41`, `fast:tuna-rice`. */
  key: string
  source: 'saved' | 'recent' | 'fast'
  name: string
  /** One portion as saved, last eaten, or written in the library. */
  macros: Macros
  /** A library meal the user pinned: ranks ahead of the rest of the library. */
  pinned?: boolean
  /** Portions it may be offered at. Defaults to PORTION_STEPS; a meal relogged exactly as eaten passes [1]. */
  steps?: readonly number[]
}

export interface NextUpInput<C extends Candidate = Candidate> {
  /** Target minus eaten, per macro. Negative when over. Null before a goal exists. */
  remaining: Macros | null
  /** The day's targets that `remaining` was measured against. Null before a goal exists. */
  target: Macros | null
  /** Local hour, 0 to 23. With the two slot lists it decides how many meals are left: see `estimateMealsLeft`. */
  hour: number
  /** Slots this user usually logs. Empty falls back to breakfast, lunch, dinner. */
  usualSlots: readonly string[]
  loggedSlotsToday: readonly string[]
  goal: GoalType
  candidates: ReadonlyArray<C>
  /** Body weight for the per-meal protein ceiling. Without it the ceiling is NO_WEIGHT_MEAL_PROTEIN_G. */
  bodyWeightKg?: number | null
}

export interface Suggestion<C extends Candidate = Candidate> {
  candidate: C
  /** Portions to eat: one of the candidate's steps. */
  multiplier: number
  /** What logging it adds: candidate macros times the multiplier. */
  adds: Macros
  /** How well `adds` fits the next meal's need. Ordering also adds `preference`. */
  score: number
}

export type NextUpStatus =
  /** No goal yet: nothing to measure against. */
  | 'no-data'
  | 'on-target'
  | 'open'

export interface NextUp<C extends Candidate = Candidate> {
  status: NextUpStatus
  /** One plain coaching line. Empty for `no-data`. */
  sentence: string
  /** Meals still to come today, including the next one. */
  mealsLeft: number
  /** The per-meal protein the sentence quotes for a split ("about 45 g each"); null when a split is not worth quoting. The widget shows this same number. */
  proteinEachG: number | null
  suggestions: Suggestion<C>[]
}

export const PORTION_STEPS = [0.5, 1, 1.5, 2] as const
/** Inside these, a macro counts as hit FOR RANKING ONLY: smaller than any food worth suggesting. Whether the day is on target uses the shared rule. */
export const PROTEIN_TOLERANCE_G = 5
const KCAL_TOLERANCE = 100
const MAX_SUGGESTIONS = 3
/** On a cut, protein done with more than this share of the day's calories uneaten is not "on target". */
const LOSE_FAR_UNDER_SHARE = 0.4
/** A suggestion may carry the meal's calorie share times this, or the share plus MEAL_KCAL_SLACK, whichever is more. */
const MEAL_KCAL_HEADROOM = 1.25
const MEAL_KCAL_SLACK = 250
/** Score cost per portion away from one: a normal portion of a good fit beats a double of a dense meal. */
const PORTION_COST = 0.2
/** Protein left under this share of a meal's dose is "nearly there": a per-meal split of it is noise. */
const NEARLY_THERE_SHARE = 1 / 3
/** A per-meal protein number under this is noise: say one meal covers it. */
const MIN_PER_MEAL_PROTEIN_G = 15
/** Without a goal's own per-meal dose, the fallback dose for "nearly there". */
const FALLBACK_DOSE_G = 30
/** The useful per-meal maximum in packages/goals/src/lifter.ts (Schoenfeld and Aragon 2018): never aim one meal above it. */
const MEAL_PROTEIN_MAX_G_PER_KG = 0.55
const NO_WEIGHT_MEAL_PROTEIN_G = 60
/** No single suggestion above these calories, whatever is left. */
const MEAL_KCAL_CEILING: Record<GoalType, number> = { lose: 900, maintain: 900, gain: 1200 }
/** A suggestion's protein stays within this multiple of the stated dose, when any candidate fits inside it. */
const PROTEIN_OVER_DOSE = 1.4

/** How much each kind of calorie miss costs, per goal. Lose and maintain also have a hard cap. */
const CALORIE_COST: Record<GoalType, { under: number; over: number }> = {
  // Under the meal's share is fine on a cut; over it is not.
  lose: { under: 0, over: 1 },
  maintain: { under: 1, over: 1 },
  // On a bulk the miss to avoid is eating too little.
  gain: { under: 1, over: 0.25 },
}

/**
 * Added to the fit when ordering. The user's own meals first (suggestions from
 * habit get eaten), then library meals they pinned, then the rest. A bonus, not
 * a tier: it settles close calls and never lifts a poor fit over a clearly better one.
 */
function preference(c: Candidate): number {
  return c.source !== 'fast' ? 0.5 : c.pinned ? 0.25 : 0
}

const scale = (m: Macros, by: number): Macros => ({
  kcal: m.kcal * by,
  protein_g: m.protein_g * by,
  carbs_g: m.carbs_g * by,
  fat_g: m.fat_g * by,
})

// ---------------------------------------------------------------------------
// Meals left today
// ---------------------------------------------------------------------------

/** Same boundaries as `slotFor` in src/data/date-utils.ts. */
const SLOTS = ['breakfast', 'lunch', 'dinner', 'snack'] as const
const DEFAULT_USUAL_SLOTS: readonly string[] = ['breakfast', 'lunch', 'dinner']

function slotIndexForHour(hour: number): number {
  return hour < 11 ? 0 : hour < 16 ? 1 : hour < 21 ? 2 : 3
}

/**
 * Meals still to come: the user's usual slots from now on that have nothing
 * logged yet. Never below three before 11:00 or two before 16:00 (someone who
 * has eaten little by late morning eats more than once more), and never below one.
 */
export function estimateMealsLeft(input: Pick<NextUpInput, 'hour' | 'usualSlots' | 'loggedSlotsToday'>): number {
  const usual = input.usualSlots.length > 0 ? input.usualSlots : DEFAULT_USUAL_SLOTS
  const now = slotIndexForHour(input.hour)
  const left = SLOTS.filter((s, i) => i >= now && usual.includes(s) && !input.loggedSlotsToday.includes(s)).length
  return Math.max(input.hour < 11 ? 3 : input.hour < 16 ? 2 : 1, left)
}

// ---------------------------------------------------------------------------
// Ranking
// ---------------------------------------------------------------------------

interface Need {
  /** Protein the next meal should deliver. 0 when protein is done. */
  protein: number
  /** The next meal's share of the calories left. 0 when calories are done. */
  kcal: number
  /** Calories left today, floored at 0. */
  kcalLeft: number
  /** No single suggestion above this. */
  kcalCeiling: number
  mealsLeft: number
  /** What is left is more than the meals left can carry at the ceilings. */
  overflow: boolean
}

function needFor(input: NextUpInput): Need | null {
  const r = input.remaining
  if (!r) return null
  const mealsLeft = estimateMealsLeft(input)
  const proteinLeft = r.protein_g > PROTEIN_TOLERANCE_G ? r.protein_g : 0
  const kcalLeft = Math.max(0, r.kcal)
  const proteinCeiling = input.bodyWeightKg ? input.bodyWeightKg * MEAL_PROTEIN_MAX_G_PER_KG : NO_WEIGHT_MEAL_PROTEIN_G
  const kcalCeiling = MEAL_KCAL_CEILING[input.goal]
  // A proper dose (the daily target over a normal day's meals) rather than a
  // sliver when the gap is small and the day is long, but never more than what
  // is actually left or than one meal can usefully carry.
  const dose = Math.min(proteinCeiling, Math.max(proteinLeft / mealsLeft, input.target ? perMealProteinG(input.target.protein_g) : 0))
  return {
    protein: Math.min(proteinLeft, dose),
    kcal: r.kcal > KCAL_TOLERANCE ? Math.min(kcalLeft / mealsLeft, kcalCeiling) : 0,
    kcalLeft,
    kcalCeiling,
    mealsLeft,
    overflow: proteinLeft > mealsLeft * proteinCeiling || (input.goal !== 'lose' && kcalLeft > mealsLeft * kcalCeiling),
  }
}

type Day = Pick<NextUpInput, 'remaining' | 'target' | 'goal'> & { remaining: Macros }

/** Protein reached on the digits Home and the widget show (target minus remaining is what was eaten). */
function proteinDone({ remaining, target }: Day): boolean {
  return target ? proteinReached(target.protein_g - remaining.protein_g, target.protein_g) : Math.round(remaining.protein_g) <= 0
}

/** A cut with protein done but most of the day's calories uneaten: not something to praise. */
function isFarUnder(input: Day, done = proteinDone(input)): boolean {
  const { remaining, target, goal } = input
  return goal === 'lose' && target != null && done && remaining.kcal > target.kcal * LOSE_FAR_UNDER_SHARE
}

/** Whether to say the day is on target: the same rule as Home and the widget, no tolerance. */
function isOnTarget(input: Day): boolean {
  const done = proteinDone(input)
  // On a cut, calories left over are not a gap to close, unless most of the day is still uneaten.
  if (input.goal === 'lose') return done && !isFarUnder(input, done)
  // A gain's calories are a target to reach: "on target" only once Home says "Target reached".
  // Maintenance has no "reached" state on Home ("80 kcal left"), so the band stands.
  const kcalDone = input.goal === 'gain' && input.target
    ? kcalReached(input.target.kcal - input.remaining.kcal, input.target.kcal)
    : input.remaining.kcal <= KCAL_TOLERANCE
  return done && kcalDone
}

/** Close enough that no food is worth suggesting: ranking only, never shown as "on target". */
function nothingWorthSuggesting(input: Day): boolean {
  const done = input.remaining.protein_g <= PROTEIN_TOLERANCE_G
  return input.goal === 'lose' ? done && !isFarUnder(input, done) : done && input.remaining.kcal <= KCAL_TOLERANCE
}

function scoreOne(adds: Macros, need: Need, goal: GoalType, multiplier: number): number | null {
  // The hard rule: a cut never gets a suggestion that takes the day over its calories.
  if (goal === 'lose' && adds.kcal > need.kcalLeft) return null
  if (goal === 'maintain' && adds.kcal > need.kcalLeft + KCAL_TOLERANCE) return null
  if (adds.kcal > need.kcalCeiling) return null
  // No one meal carries much more than its share of what is left today.
  if (need.kcal > 0 && adds.kcal > Math.max(need.kcal * MEAL_KCAL_HEADROOM, need.kcal + MEAL_KCAL_SLACK)) return null

  // Too small to be worth a tap.
  if (need.protein > 0 ? adds.protein_g < need.protein * 0.25 : adds.kcal < need.kcal * 0.25) return null

  // Protein past the need earns nothing extra and costs nothing: overshooting protein is fine.
  const proteinClosed = need.protein > 0 ? Math.min(adds.protein_g, need.protein) / need.protein : 1

  // A cut only gets here with protein done when the day is far under its
  // calories: then eating too little is a miss too, as on maintenance.
  const cost = goal === 'lose' && need.protein === 0 ? CALORIE_COST.maintain : CALORIE_COST[goal]
  const basis = Math.max(need.kcal, KCAL_TOLERANCE)
  const under = Math.max(0, need.kcal - adds.kcal) / basis
  const over = Math.max(0, adds.kcal - need.kcal) / basis
  // Not floored at zero: with calories covered and protein open, a 1,000 kcal
  // option must rank below a 300 kcal one, not tie with it.
  const calorieFit = 1 - (cost.under * under + cost.over * over)

  // Protein gap first, calorie gap second.
  return 2 * proteinClosed + calorieFit - PORTION_COST * Math.abs(multiplier - 1)
}

/**
 * Every candidate that fits, each at its best portion, best first. `nextUp`
 * takes the top three; the Fast Meals screen uses the whole order.
 */
export function rankCandidates<C extends Candidate>(input: NextUpInput<C>): Suggestion<C>[] {
  const need = needFor(input)
  if (!need || !input.remaining || nothingWorthSuggesting({ ...input, remaining: input.remaining })) return []

  // First only portions near the stated dose; if none fits, any protein amount.
  const inBand = rankWithin(input, need, need.protein > 0 ? need.protein * PROTEIN_OVER_DOSE : Infinity)
  return inBand.length > 0 || need.protein === 0 ? inBand : rankWithin(input, need, Infinity)
}

function rankWithin<C extends Candidate>(input: NextUpInput<C>, need: Need, maxProtein: number): Suggestion<C>[] {
  const ranked: Suggestion<C>[] = []
  for (const candidate of input.candidates) {
    let best: Suggestion<C> | null = null
    for (const multiplier of candidate.steps ?? PORTION_STEPS) {
      const adds = scale(candidate.macros, multiplier)
      if (adds.protein_g > maxProtein) continue
      const score = scoreOne(adds, need, input.goal, multiplier)
      if (score == null) continue
      // On a tie, the portion closest to "as usually eaten" wins.
      const better =
        !best || score > best.score + 1e-9 || (Math.abs(score - best.score) <= 1e-9 && Math.abs(multiplier - 1) < Math.abs(best.multiplier - 1))
      if (better) best = { candidate, multiplier, adds, score }
    }
    if (best) ranked.push(best)
  }

  return ranked.sort(
    (a, b) =>
      b.score + preference(b.candidate) - (a.score + preference(a.candidate)) ||
      a.candidate.name.localeCompare(b.candidate.name),
  )
}

// ---------------------------------------------------------------------------
// The sentence
// ---------------------------------------------------------------------------

const COUNT_WORDS = ['Zero', 'One', 'Two', 'Three', 'Four', 'Five', 'Six']
const g = (n: number) => `${Math.round(n)} g`
const kcal = (n: number) => `${Math.round(n).toLocaleString('en-US')} kcal`
/** "About 30 g": the nearest 5, because nobody plates 31 g of protein. */
const about = (n: number) => Math.max(5, Math.round(n / 5) * 5)

/** What the sentence says is left is what Home shows: no tolerance on the words. */
function shownProteinLeft(input: NextUpInput): number {
  const r = input.remaining!
  return input.target ? wholeProteinLeft(input.target.protein_g - r.protein_g, input.target.protein_g) : Math.max(0, Math.round(r.protein_g))
}

/** The dose the suggestions were ranked against, rounded; null when protein is done or too little is left to split across meals. */
function proteinEach(need: Need, proteinLeft: number): number | null {
  if (proteinLeft <= 0) return null
  if (!need.overflow && need.mealsLeft > 1 && proteinLeft / need.mealsLeft < MIN_PER_MEAL_PROTEIN_G) return null
  return about(need.protein)
}

function sentenceFor(input: NextUpInput, need: Need, hasSuggestions: boolean): string {
  const r = input.remaining!
  const goal = input.goal
  const mealsLeft = need.mealsLeft
  const proteinLeft = shownProteinLeft(input)
  const kcalLeft = goal === 'gain' ? Math.max(0, Math.round(r.kcal)) : r.kcal > KCAL_TOLERANCE ? r.kcal : 0

  if (isFarUnder({ ...input, remaining: r })) {
    return `Protein is done. You still have about ${kcal(Math.round(r.kcal / 50) * 50)} to eat today.`
  }

  if (isOnTarget({ ...input, remaining: r })) {
    return goal === 'lose'
      ? 'Protein is done for today. Nice work.'
      : 'Protein and calories are both on target for today. Nice work.'
  }

  // A cut with protein still open and no calorie room for a useful option.
  if (goal !== 'gain' && proteinLeft > 0 && !hasSuggestions && input.candidates.length > 0) {
    return r.kcal <= 0
      ? `You've reached today's calories with ${g(proteinLeft)} of protein still open. That's fine. Tomorrow, start with a protein-first meal.`
      : `You have ${kcal(r.kcal)} left and ${g(proteinLeft)} of protein still open. That's close enough for today.`
  }

  const meals = `${COUNT_WORDS[mealsLeft] ?? mealsLeft} ${mealsLeft === 1 ? 'meal' : 'meals'} left`
  const dose = input.target ? perMealProteinG(input.target.protein_g) : FALLBACK_DOSE_G

  // A few grams of protein left: a per-meal protein split is noise, so guide by what is still open.
  if (proteinLeft > 0 && proteinLeft < dose * NEARLY_THERE_SHARE) {
    // Calories small too: under the same share of a normal meal's calories.
    const kcalSmall = kcalLeft < (input.target ? input.target.kcal / DEFAULT_PROTEIN_MEALS : 0) * NEARLY_THERE_SHARE
    if (kcalLeft === 0 || kcalSmall) {
      return kcalLeft === 0
        ? `Today is nearly done: ${g(proteinLeft)} protein to go.`
        : `Today is nearly done: ${g(proteinLeft)} protein and ${kcal(kcalLeft)} to go.`
    }
    if (goal === 'lose') return `Protein is nearly there: ${g(proteinLeft)} to go, with ${kcal(kcalLeft)} of room today.`
    return mealsLeft === 1
      ? `Protein is nearly there. ${kcal(kcalLeft)} to go in your last meal.`
      : `Protein is nearly there. ${kcal(kcalLeft)} to go, about ${Math.round(kcalLeft / mealsLeft / 10) * 10} at each of ${mealsLeft} meals.`
  }

  if (proteinLeft > 0) {
    const first =
      kcalLeft === 0
        ? `You still need ${g(proteinLeft)} protein. Calories are covered, so keep it lean.`
        : goal === 'lose'
          ? `You still need ${g(proteinLeft)} protein and have ${kcal(kcalLeft)} left.`
          : `You still need ${g(proteinLeft)} protein and ${kcal(kcalLeft)}.`
    const each = proteinEach(need, proteinLeft)
    if (need.overflow) {
      const worth = mealsLeft === 1 ? "one meal's" : `${(COUNT_WORDS[mealsLeft] ?? String(mealsLeft)).toLowerCase()} meals'`
      const gap = goal === 'lose' || kcalLeft === 0 ? `${g(proteinLeft)} protein` : `${g(proteinLeft)} protein and ${kcal(kcalLeft)}`
      return `${gap} to go. That is more than ${worth} worth, so get what you can: about ${each} g at each meal, and a shake or snack between.`
    }
    if (each == null) return `${first} One meal with about ${about(proteinLeft)} g covers it.`
    return mealsLeft === 1 ? `${first} ${meals}, so aim for about ${each} g in it.` : `${first} ${meals}, so aim for about ${each} g each.`
  }

  // Protein done, calories still short (gain or maintain).
  const first = `Protein is done. You still need ${kcal(kcalLeft)}.`
  const each = Math.round(need.kcal / 50) * 50
  if (need.overflow) return `${first} That is more than one sitting should carry, so about ${kcal(each)} at each meal, and a snack between.`
  return mealsLeft === 1 ? `${first} ${meals} to get there.` : `${first} ${meals}, so about ${kcal(each)} each.`
}

export function nextUp<C extends Candidate>(input: NextUpInput<C>): NextUp<C> {
  const mealsLeft = estimateMealsLeft(input)
  if (!input.remaining) return { status: 'no-data', sentence: '', mealsLeft, proteinEachG: null, suggestions: [] }

  const suggestions = rankCandidates(input).slice(0, MAX_SUGGESTIONS)
  const need = needFor(input)!
  return {
    status: isOnTarget({ ...input, remaining: input.remaining }) ? 'on-target' : 'open',
    sentence: sentenceFor(input, need, suggestions.length > 0),
    mealsLeft,
    proteinEachG: proteinEach(need, shownProteinLeft(input)),
    suggestions,
  }
}
