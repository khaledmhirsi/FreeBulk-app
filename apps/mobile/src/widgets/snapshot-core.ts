import { kcalRemaining, proteinLeft, type Goal } from '@nutai/goals'
import { nextUp, type Macros } from '../features/coach/next-up-core'
import { calorieCaption } from '../features/training/goal-copy'

/**
 * The pure half of the widget snapshot: numbers in, the exact words and
 * fractions a widget draws out. ZERO React Native imports, so it runs under
 * Node in tests. The widget layout cannot import anything (it is serialised
 * into the extension), so every sentence it shows is decided here.
 */

export interface MacroProgress {
  eaten_g: number
  target_g: number
}

/** One number with its caption, ready to draw. */
export interface WidgetBlock {
  /** The big number, formatted: "68", "1,240". */
  value: string
  /** What the number is: "g protein to go", "kcal left". */
  caption: string
  /** Both on one line, for the Lock Screen and the secondary line. */
  line: string
  /** Eaten over target, 0 to 1. */
  fraction: number
  /** The target is met and meeting it is the aim: drawn as a calm tick, never a warning. */
  reached: boolean
}

export interface TodaySnapshot {
  /** YYYY-MM-DD in the device's local time. A widget showing another day's snapshot draws `proteinNewDay` instead. */
  date: string
  kcalEaten: number
  /** null until onboarding has produced a goal. Widgets show a "Set up FreeBulk" state. */
  kcalTarget: number | null
  /** Same rule as Home: budget target − eaten, against the training-adjusted target. Negative means over. */
  kcalRemaining: number | null
  /** Carried in from yesterday (0 when rollover is off). */
  rolloverKcal: number
  /** Burned calories added to today's budget (0 unless the user opted in). */
  burnedAddedKcal: number
  /** Health steps today, null when unknown. */
  steps: number | null
  /** Consecutive days with a logged meal; today being unlogged never breaks it. */
  streakDays: number
  protein: MacroProgress | null
  carbs: MacroProgress | null
  fat: MacroProgress | null
  mealCount: number
  /** Scans still analysing contribute 0 kcal. Show "+N pending" rather than a number that grows later. */
  pendingCount: number
  /** What leads. Protein unless the user chose calories as their Today emphasis. */
  hero: 'protein' | 'calories'
  proteinBlock: WidgetBlock | null
  /** Worded for the goal by `calorieCaption`: "to go" on a gain, "left" otherwise. */
  kcalBlock: WidgetBlock | null
  /**
   * The protein block of a day with nothing logged. Shown once the snapshot's
   * date has passed, so a new day never shows yesterday's numbers. Protein
   * only: tomorrow's calories can shift with training and rollover.
   */
  proteinNewDay: WidgetBlock | null
  /** One short coaching line for the medium widget. Empty before a goal exists. */
  next: string
  /** epoch ms */
  updatedAt: number
}

/** The slice of `TodayState` a snapshot is built from, plus the two meal-slot lists the coach reads. */
export interface SnapshotInput {
  date: string
  goal: { goalType: Goal; protein_g: number; carbs_g: number; fat_g: number } | null
  budget: { targetKcal: number; rolloverKcal: number; burnedAddedKcal: number } | null
  totals: { kcal: number; protein_g: number; carbs_g: number; fat_g: number; mealCount: number; pendingCount: number }
  health: { stepsToday: number | null } | null
  streak: { days: number }
  prefs: { streakEnabled: boolean; todayEmphasis: string }
  usualSlots: readonly string[]
  loggedSlotsToday: readonly string[]
  bodyWeightKg?: number | null
}

const num = (n: number) => Math.round(n).toLocaleString('en-US')
const fraction = (eaten: number, target: number) => (target > 0 ? Math.min(1, Math.max(0, eaten / target)) : 0)

/** Protein is a target to reach on every goal, so it always counts down "to go". */
export function proteinBlock(eaten_g: number, target_g: number): WidgetBlock {
  const left = proteinLeft(eaten_g, target_g)
  return left > 0
    ? { value: num(left), caption: 'g protein to go', line: `${num(left)} g protein to go`, fraction: fraction(eaten_g, target_g), reached: false }
    : { value: num(eaten_g), caption: 'g protein eaten', line: 'Protein target reached', fraction: 1, reached: true }
}

export function kcalBlock(goalType: Goal, eatenKcal: number, targetKcal: number): WidgetBlock {
  const caption = calorieCaption({ goalType, remainingKcal: kcalRemaining(eatenKcal, targetKcal) })
  if (caption.tone === 'success') {
    return { value: num(eatenKcal), caption: 'kcal eaten', line: 'Calorie target reached', fraction: 1, reached: true }
  }
  // Every other caption starts with its number: "1,240 kcal left", "180 kcal over today".
  const space = caption.text.indexOf(' ')
  return {
    value: caption.text.slice(0, space),
    caption: caption.text.slice(space + 1),
    line: caption.text,
    fraction: fraction(eatenKcal, targetKcal),
    reached: false,
  }
}

/**
 * The coach's advice, cut to one widget line. Whether the day is done and how
 * many meals are left come from the coach engine, so the widget and the Next Up
 * card cannot disagree.
 */
export function nextLine(input: {
  goalType: Goal
  /** Target minus eaten. Negative when over. */
  remaining: Macros
  target: Macros
  hour: number
  usualSlots: readonly string[]
  loggedSlotsToday: readonly string[]
  /** The coach caps a meal's protein by body weight, so the widget must pass the same weight. */
  bodyWeightKg?: number | null
}): string {
  const { status, mealsLeft, proteinEachG } = nextUp({
    remaining: input.remaining,
    target: input.target,
    hour: input.hour,
    usualSlots: input.usualSlots,
    loggedSlotsToday: input.loggedSlotsToday,
    bodyWeightKg: input.bodyWeightKg,
    goal: input.goalType,
    candidates: [],
  })
  if (status === 'on-target') return 'On target for today. Nice work.'

  const protein = proteinLeft(input.target.protein_g - input.remaining.protein_g, input.target.protein_g)
  if (protein === 0) return `Protein done, ${calorieCaption({ goalType: input.goalType, remainingKcal: input.remaining.kcal }).text}`
  // Goal-neutral on purpose: on a gain, covered calories are not a reason to hold back.
  if (input.remaining.kcal <= 0) return `Calories are covered. ${protein} g protein to go.`
  // The per-meal figure the Next Up card quotes, when it quotes one; otherwise just the count.
  // The coach never quotes under a quarter of the target per meal; when that floor is above an even
  // split (allowing for its 5 g rounding) the line would not add up, so it gives the count instead.
  return mealsLeft > 1 && proteinEachG != null && (proteinEachG - 2.5) * mealsLeft <= protein
    ? `${protein} g protein to go, about ${proteinEachG} g at each of ${mealsLeft} meals`
    : `${protein} g protein to go, ${mealsLeft === 1 ? 'one meal' : `${mealsLeft} meals`} left today`
}

export function buildSnapshot(t: SnapshotInput, now: number, hour = new Date(now).getHours()): TodaySnapshot {
  const { goal, totals, budget } = t
  const ready = goal != null && budget != null
  return {
    date: t.date,
    kcalEaten: Math.round(totals.kcal),
    kcalTarget: budget ? budget.targetKcal : null,
    kcalRemaining: budget ? kcalRemaining(totals.kcal, budget.targetKcal) : null,
    rolloverKcal: budget?.rolloverKcal ?? 0,
    burnedAddedKcal: budget?.burnedAddedKcal ?? 0,
    protein: goal ? { eaten_g: Math.round(totals.protein_g), target_g: Math.round(goal.protein_g) } : null,
    carbs: goal ? { eaten_g: Math.round(totals.carbs_g), target_g: Math.round(goal.carbs_g) } : null,
    fat: goal ? { eaten_g: Math.round(totals.fat_g), target_g: Math.round(goal.fat_g) } : null,
    mealCount: totals.mealCount,
    pendingCount: totals.pendingCount,
    hero: t.prefs.todayEmphasis === 'calories' ? 'calories' : 'protein',
    proteinBlock: ready ? proteinBlock(totals.protein_g, goal.protein_g) : null,
    kcalBlock: ready ? kcalBlock(goal.goalType, totals.kcal, budget.targetKcal) : null,
    proteinNewDay: ready ? proteinBlock(0, goal.protein_g) : null,
    next: ready
      ? nextLine({
          goalType: goal.goalType,
          remaining: {
            kcal: budget.targetKcal - totals.kcal,
            protein_g: goal.protein_g - totals.protein_g,
            carbs_g: goal.carbs_g - totals.carbs_g,
            fat_g: goal.fat_g - totals.fat_g,
          },
          target: { kcal: budget.targetKcal, protein_g: goal.protein_g, carbs_g: goal.carbs_g, fat_g: goal.fat_g },
          hour,
          usualSlots: t.usualSlots,
          loggedSlotsToday: t.loggedSlotsToday,
          bodyWeightKg: t.bodyWeightKg,
        })
      : '',
    steps: t.health?.stepsToday ?? null,
    streakDays: t.prefs.streakEnabled ? t.streak.days : 0,
    updatedAt: now,
  }
}

/** Where one meal slot ends and the next begins: the hours `slotFor` uses. The "next" line changes at each. */
const SLOT_HOURS = [11, 16, 21]

export interface TimelineEntry {
  date: Date
  snapshot: TodaySnapshot
}

/**
 * What the widget shows from now until it is next pushed: now, each later
 * meal-slot boundary today (so "2 meals" does not linger into the evening), and
 * five seconds past local midnight. That last entry carries the same snapshot on
 * purpose: its date is then yesterday's, which is what makes the layout switch
 * to the new-day state.
 */
export function buildTimeline(t: SnapshotInput, now: number): TimelineEntry[] {
  const d = new Date(now)
  const at = (hour: number, second: number) => new Date(d.getFullYear(), d.getMonth(), d.getDate(), hour, 0, second)
  const entries: TimelineEntry[] = [{ date: d, snapshot: buildSnapshot(t, now) }]
  for (const hour of SLOT_HOURS) {
    if (hour > d.getHours()) entries.push({ date: at(hour, 0), snapshot: buildSnapshot(t, now, hour) })
  }
  entries.push({ date: at(24, 5), snapshot: entries[entries.length - 1]!.snapshot })
  return entries
}
