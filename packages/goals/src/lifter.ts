/**
 * Lifter targets: protein as a g/kg choice, per-meal protein, and the weekly
 * rate-of-change band a trend is read against.
 *
 * Numbers come from research_notes/Athlete nutrition app features/muscle_gain_evidence.md.
 * Each constant says whether that file VERIFIED it this sprint or only RECALLED
 * it (source confirmed, number not re-read) or whether it is an app CONVENTION.
 *
 * Same rule as index.ts: numbers and neutral explanations, never a verdict.
 */
import type { Goal } from './index.js'

// ---------------------------------------------------------------------------
// Protein
// ---------------------------------------------------------------------------

/**
 * VERIFIED: Morton 2018 meta-analysis finds no further lean-mass gain past
 * 1.6 g/kg/day. RECALLED: 2.2 as the upper bound of its interval (the research
 * note tags that number recalled, not re-read). On a cut, Roberts 2020 supports
 * 1.6 to 2.7 g/kg body weight (RECALLED: Helms 2014, 2.3 to 3.1 g/kg of LEAN
 * mass, which the app cannot use because it never estimates body fat).
 * 1.9 is the midpoint and the plan's own default for gain and maintain
 * (MACRO_RULES in index.ts; lose defaults to 2.2), a CONVENTION. It has to stay
 * a preset, or an untouched plan reads as "Custom" in Edit Goals.
 */
export const PROTEIN_PRESETS = [
  {
    gPerKg: 1.6,
    explanation: 'Where the research stops finding extra muscle from more protein. Leaves the most room for carbs.',
  },
  {
    gPerKg: 1.9,
    explanation: 'Between the two. A common default.',
  },
  {
    gPerKg: 2.2,
    explanation: 'Upper end of the estimate’s range. Often used when cutting.',
  },
] as const

export type ProteinPerKg = (typeof PROTEIN_PRESETS)[number]['gPerKg']

/** Whole grams, like every other displayed macro. */
export function proteinTargetG(weightKg: number, gPerKg: number): number {
  return Math.round(weightKg * gPerKg)
}

/** The preset a stored protein target corresponds to at this weight, if any. */
export function matchingProteinPreset(weightKg: number, protein_g: number): ProteinPerKg | null {
  return PROTEIN_PRESETS.find((p) => proteinTargetG(weightKg, p.gPerKg) === Math.round(protein_g))?.gPerKg ?? null
}

/** VERIFIED: Schoenfeld and Aragon 2018, about 0.4 g/kg per meal across at least 4 meals, 0.55 g/kg the useful maximum. */
export const DEFAULT_PROTEIN_MEALS = 4

/**
 * The daily target split evenly. Not capped at the per-meal maximum: the daily
 * total matters more than the split, so the meals must still add up to it.
 */
export function perMealProteinG(dailyProtein_g: number, meals: number = DEFAULT_PROTEIN_MEALS): number {
  return Math.round(dailyProtein_g / Math.max(1, Math.round(meals)))
}

// ---------------------------------------------------------------------------
// Weekly rate of change
// ---------------------------------------------------------------------------

export type TrainingExperience = 'beginner' | 'intermediate' | 'advanced'

/** Signed % of body weight per week: negative is losing. lowPct <= highPct. */
export interface RateBand {
  lowPct: number
  highPct: number
}

/**
 * RECALLED, not re-verified this sprint: gain 0.25 to 0.5 %/week (Iraki 2019),
 * loss 0.5 to 1 %/week (Helms 2014).
 * The slower band for advanced lifters is common coaching guidance, not a trial
 * result (Iraki 2019 gives the direction; "0.25 or less" is the convention).
 * The maintain band (within a quarter percent either way) is an app CONVENTION.
 */
export function recommendedRateBand(goal: Goal, experience: TrainingExperience = 'intermediate'): RateBand {
  if (goal === 'lose') return { lowPct: -1, highPct: -0.5 }
  if (goal === 'maintain') return { lowPct: -0.25, highPct: 0.25 }
  return experience === 'advanced' ? { lowPct: 0, highPct: 0.25 } : { lowPct: 0.25, highPct: 0.5 }
}

export type PaceStatus = 'on_pace' | 'slower' | 'faster' | 'unknown'

export interface PaceReading {
  status: PaceStatus
  /** Observed change as signed % of body weight per week. Null when there is no slope. */
  pctPerWeek: number | null
  band: RateBand
  /** One neutral sentence. Never a verdict on the person. */
  sentence: string
}

const SENTENCES: Record<Goal, Record<Exclude<PaceStatus, 'unknown'>, string>> = {
  gain: {
    on_pace: 'On pace. Your trend sits inside the recommended range for a lean gain.',
    slower:
      'Slower than planned. Fine if your lifts are still going up; otherwise consider a slightly larger surplus.',
    faster:
      'Faster than planned: mostly fine for a week or two. If it continues, consider a slightly smaller surplus, since faster gain tends to add more fat.',
  },
  lose: {
    on_pace: 'On pace. Your trend sits inside the recommended range for keeping muscle while cutting.',
    slower: 'Slower than planned. Still progress; no change needed.',
    faster:
      'Faster than planned: mostly fine for a week or two. If it continues, consider eating a little more to protect muscle and training.',
  },
  maintain: {
    on_pace: 'Holding steady.',
    slower: 'Drifting down: mostly fine for a week or two. If it continues, consider eating a little more.',
    faster: 'Drifting up: mostly fine for a week or two. If it continues, consider eating a little less.',
  },
}

/**
 * Read an observed trend slope against the band for this goal.
 *
 * "slower" and "faster" are measured in the goal's own direction, so losing
 * 1.3 %/week on a cut is "faster" and losing weight on a bulk is "slower".
 * For maintain, "slower" means drifting down and "faster" drifting up.
 */
export function classifyPace(input: {
  goal: Goal
  experience?: TrainingExperience | undefined
  weightKg: number
  /** Slope of the smoothed trend, kg per week, signed. */
  slopeKgPerWeek: number | null
}): PaceReading {
  const band = recommendedRateBand(input.goal, input.experience)
  if (input.slopeKgPerWeek == null || !(input.weightKg > 0)) {
    return { status: 'unknown', pctPerWeek: null, band, sentence: 'Not enough weigh-ins yet to read a pace.' }
  }
  const pct = (input.slopeKgPerWeek / input.weightKg) * 100
  const below = pct < band.lowPct
  const above = pct > band.highPct
  // On a cut the band is negative: below it means losing faster than planned.
  const status: PaceStatus =
    !below && !above ? 'on_pace' : input.goal === 'lose' ? (below ? 'faster' : 'slower') : below ? 'slower' : 'faster'

  const opposite = (input.goal === 'gain' && pct < 0) || (input.goal === 'lose' && pct > 0)
  const sentence = opposite
    ? input.goal === 'gain'
      ? 'Your trend is moving down while the plan is to gain. Consider eating more on most days.'
      : 'Your trend moved up this week. One week says little; give it another before changing anything.'
    : SENTENCES[input.goal][status]

  return { status, pctPerWeek: pct, band, sentence }
}
