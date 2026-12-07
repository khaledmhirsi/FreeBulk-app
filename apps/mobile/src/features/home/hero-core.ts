import { DEFAULT_PROTEIN_MEALS, kcalRemaining, proteinLeft, proteinReached as reachedProtein, type Goal } from '@nutai/goals'
import type { TodayEmphasis } from '../../data/preferences-core'
import type { DayBudget } from '../../data/today-core'
import { calorieCaption } from '../training/goal-copy'

/**
 * The two headline meters on Home: protein and calories, in the order the
 * `todayEmphasis` preference asks for. Pure TypeScript, tested under Node.
 *
 * Whole numbers throughout, the way the screen shows them, so "reached" can
 * never disagree with the digits next to it.
 */
export interface HeroMeter {
  key: 'protein' | 'calories'
  label: string
  eaten: number
  target: number
  unit: 'g' | 'kcal'
  /** eaten / target, unclamped. 0 when there is no target. */
  progress: number
  /** "112 g to go", "Target reached", "120 kcal over today". Never a judgement. Empty for a past day that did not reach it. */
  caption: string
  /** The success state: protein at or past target, or a gain goal that reached its calories. */
  reached: boolean
  /** The whole meter for VoiceOver, units spelled out. */
  spoken: string
}

const n = (v: number) => Math.round(v).toLocaleString('en-US')
const spell = (s: string) => s.replace(/\bkcal\b/g, 'kilocalories').replace(/\bg\b/g, 'grams')

function meter(m: Omit<HeroMeter, 'progress' | 'spoken'>, isToday: boolean): HeroMeter {
  // "To go" and "over today" are about a day still in progress; a finished day just states its numbers.
  const caption = isToday || m.reached ? m.caption : ''
  return {
    ...m,
    caption,
    progress: m.target > 0 ? m.eaten / m.target : 0,
    spoken: spell(`${m.label}: ${n(m.eaten)} of ${n(m.target)} ${m.unit}.${caption ? ` ${caption}.` : ''}`),
  }
}

export function heroMeters(input: {
  goalType: Goal
  emphasis: TodayEmphasis
  isToday: boolean
  kcal: number
  /** The day's budget: what "left" is measured against. */
  targetKcal: number
  protein_g: number
  proteinTarget_g: number
}): { lead: HeroMeter; second: HeroMeter } {
  const eatenP = Math.round(input.protein_g)
  const targetP = Math.round(input.proteinTarget_g)
  const proteinReached = reachedProtein(input.protein_g, input.proteinTarget_g)
  const protein = meter({
    key: 'protein',
    label: 'Protein',
    eaten: eatenP,
    target: targetP,
    unit: 'g',
    caption: proteinReached ? 'Target reached' : `${n(proteinLeft(input.protein_g, input.proteinTarget_g))} g to go`,
    reached: proteinReached,
  }, input.isToday)

  const eatenK = Math.round(input.kcal)
  const targetK = Math.round(input.targetKcal)
  const cap = calorieCaption({ goalType: input.goalType, remainingKcal: kcalRemaining(input.kcal, input.targetKcal) })
  const calories = meter({
    key: 'calories',
    label: 'Calories',
    eaten: eatenK,
    target: targetK,
    unit: 'kcal',
    caption: cap.text,
    reached: cap.tone === 'success',
  }, input.isToday)

  // Protein leads unless the user asked for calories first.
  return input.emphasis === 'calories' ? { lead: calories, second: protein } : { lead: protein, second: calories }
}

/** "Target 3,050 kcal = your usual 2,850 + 200 rolled over + 150 burned"; null when the target is the base. */
export function budgetNote(budget: DayBudget): string | null {
  if (budget.targetKcal === budget.baseKcal) return null
  const rolled = budget.rolloverKcal > 0 ? ` + ${n(budget.rolloverKcal)} rolled over` : ''
  const burned = budget.burnedAddedKcal > 0 ? ` + ${n(budget.burnedAddedKcal)} burned` : ''
  return `Target ${n(budget.targetKcal)} kcal = your usual ${n(budget.baseKcal)}${rolled}${burned}`
}

const WORDS = ['No', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight']

/**
 * "Protein meals: 2 of 4": how many of the day's meals were a real protein
 * feeding. Spreading protein over about four meals is the evidence-backed habit
 * (muscle_gain_evidence.md); a feeding counts at 20 g, or 0.25 g/kg when body
 * weight is known and that is more. Never a judgement when it is low.
 */
export function proteinMeals(input: {
  meals: Array<{ protein_g: number }>
  bodyWeightKg?: number | null
}): { count: number; target: number; minimum_g: number; text: string; spoken: string } {
  const target = DEFAULT_PROTEIN_MEALS
  const w = input.bodyWeightKg ?? 0
  const minimum_g = Math.max(20, Math.round(w > 0 ? 0.25 * w : 0))
  const count = input.meals.filter((m) => Math.round(m.protein_g) >= minimum_g).length
  const word = WORDS[count] ?? String(count)
  return {
    count,
    target,
    minimum_g,
    text: `Protein meals: ${Math.min(count, target)} of ${target}`,
    spoken: `${word} ${count === 1 ? 'meal' : 'meals'} today had at least ${minimum_g} grams of protein. Aim for about ${target} across the day.`,
  }
}
