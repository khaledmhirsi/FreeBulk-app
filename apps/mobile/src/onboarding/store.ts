import { useSyncExternalStore } from 'react'
import type { ActivityLevel, Goal, Sex } from '@nutai/goals'
import type { ProviderId } from '@nutai/prompt'

/**
 * Onboarding answers.
 *
 * EVERY FIELD HERE HAS A CONSUMER. That is the rule this file is written against.
 *
 *   goal                                 -> direction of the plan, and the macro rule
 *   sex, birthYear, heightCm, weightKg   -> Mifflin-St Jeor, directly
 *   workoutsPerWeek                      -> the activity multiplier
 *   desiredWeightKg                      -> pace, and the target line on Progress
 *   provider, providerModel              -> photo scan
 *
 * If a field is ever added here without a consumer, delete the screen instead.
 */

export type WorkoutFrequency = '0-2' | '3-5' | '6+'
export type UnitSystem = 'imperial' | 'metric'

export interface OnboardingAnswers {
  sex: Sex | null
  workoutsPerWeek: WorkoutFrequency | null
  birthYear: number | null
  birthMonth: number | null
  birthDay: number | null
  heightCm: number | null
  weightKg: number | null
  units: UnitSystem
  goal: Goal | null
  desiredWeightKg: number | null
  /** 'none' means no cloud key; search and manual logging still work. */
  provider: ProviderId | 'none' | undefined
  providerModel: string | null
}

/** Regions that weigh people in pounds; everywhere else starts in kilograms. No region keeps pounds. */
export function unitsForLocale(locale: string | undefined): UnitSystem {
  const region = locale?.split('-').slice(1).find((part) => /^[A-Z]{2}$/.test(part))
  return !region || ['US', 'LR', 'MM'].includes(region) ? 'imperial' : 'metric'
}

const EMPTY: OnboardingAnswers = {
  sex: null,
  workoutsPerWeek: null,
  birthYear: null,
  birthMonth: null,
  birthDay: null,
  heightCm: null,
  weightKg: null,
  units: unitsForLocale(Intl.DateTimeFormat().resolvedOptions().locale),
  goal: null,
  desiredWeightKg: null,
  provider: undefined,
  providerModel: null,
}

let answers: OnboardingAnswers = { ...EMPTY }
const listeners = new Set<() => void>()

function emit() {
  for (const l of listeners) l()
}

export function useAnswers(): OnboardingAnswers {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l)
      return () => listeners.delete(l)
    },
    () => answers,
    () => answers,
  )
}

export function setAnswer<K extends keyof OnboardingAnswers>(
  key: K,
  value: OnboardingAnswers[K],
): void {
  answers = { ...answers, [key]: value }
  emit()
}

export function getAnswers(): OnboardingAnswers {
  return answers
}

export function resetAnswers(): void {
  answers = { ...EMPTY }
  emit()
}

/** Workout frequency to the activity multiplier the goals math expects. */
export function activityFor(w: WorkoutFrequency | null): ActivityLevel {
  switch (w) {
    case '0-2':
      return 'light'
    case '3-5':
      return 'moderate'
    case '6+':
      return 'active'
    default:
      return 'sedentary'
  }
}

/**
 * Age from the birth date, using a caller-supplied "today" so this stays pure.
 *
 * LOCAL calendar dates, the way the person reads their own birthday. This is
 * the one age calculation: the birth screen's readout and the under-18 guard
 * both use it, so they cannot be a day apart around a birthday.
 */
export function ageFrom(
  a: { birthYear?: number | null; birthMonth?: number | null; birthDay?: number | null },
  todayMs: number,
): number {
  if (a.birthYear == null) return 30
  const now = new Date(todayMs)
  let age = now.getFullYear() - a.birthYear
  const monthNow = now.getMonth() + 1
  const m = a.birthMonth ?? 1
  const d = a.birthDay ?? 1
  if (monthNow < m || (monthNow === m && now.getDate() < d)) age--
  return Math.max(13, Math.min(100, age))
}

export const LB_PER_KG = 2.20462

export const lbToKg = (lb: number): number => lb / LB_PER_KG
export const kgToLb = (kg: number): number => kg * LB_PER_KG

/** Where the weight ruler starts: a round number in the unit shown (175 lb or 80 kg), until the user moves it. */
export const defaultWeightKg = (units: UnitSystem): number => (units === 'imperial' ? lbToKg(175) : 80)
