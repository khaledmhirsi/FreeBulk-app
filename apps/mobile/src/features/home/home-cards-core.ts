import type { Area } from '../../theme/area'
import { formatDurationShort } from '../sleep/sleep-core'

/** One of Home's four area cards. Pure, so the wording is tested without a device. */
export interface HomeCard {
  key: 'food' | 'water' | 'sleep' | 'training'
  area: Area
  value: string
  label: string
  /** 0..1; no bar when undefined. */
  progress?: number
  /** The card's quick action, offered on today only. */
  action: 'glass' | 'sleep' | 'start' | 'resume' | null
  /** The whole card for VoiceOver, units spelled out. */
  spoken: string
}

// The Hero's formatter: the device's own digit grouping.
const fmt = (n: number) => Math.round(n).toLocaleString()
const clamp = (p: number) => (Number.isFinite(p) ? Math.min(1, Math.max(0, p)) : 0)
const litres = (ml: number) => (Math.max(0, ml) / 1000).toFixed(1)

/** "7 hours 30 minutes", "8 hours", "1 hour", "45 minutes". */
function spokenDuration(minutes: number): string {
  const total = Math.max(0, Math.round(minutes))
  const h = Math.floor(total / 60)
  const m = total % 60
  const hours = h === 1 ? '1 hour' : `${h} hours`
  const mins = m === 1 ? '1 minute' : `${m} minutes`
  return h === 0 ? mins : m === 0 ? hours : `${hours} ${mins}`
}

export function homeCards(i: {
  isToday: boolean
  /** Meals logged on the day. */
  meals: number
  kcal: number
  /** The day's calorie budget; null with no plan. */
  kcalTarget: number | null
  waterMl: number
  waterGoalMl: number
  /** Undefined until the night is read: the card stays blank instead of inviting a log that may exist. */
  sleepMinutes: number | null | undefined
  workout: { value: string; spoken: string }
  isTraining: boolean
  /** A workout is under way (Workouts' startCard says Resume): the pill resumes it. */
  workoutInProgress: boolean
}): HomeCard[] {
  const meals = i.meals === 0 ? 'No meals' : `${fmt(i.meals)} ${i.meals === 1 ? 'meal' : 'meals'}`
  const night = i.sleepMinutes
  return [
    {
      key: 'food',
      area: 'food',
      value: meals,
      label: `${fmt(i.kcal)} kcal eaten`,
      ...(i.kcalTarget != null && i.kcalTarget > 0 ? { progress: clamp(i.kcal / i.kcalTarget) } : {}),
      action: null,
      spoken: `Food: ${meals}, ${fmt(i.kcal)} kilocalories eaten`,
    },
    {
      key: 'water',
      area: 'water',
      value: `${litres(i.waterMl)} L`,
      label: `of ${litres(i.waterGoalMl)} L water`,
      progress: i.waterGoalMl > 0 ? clamp(i.waterMl / i.waterGoalMl) : 0,
      action: i.isToday ? 'glass' : null,
      spoken: `Water: ${litres(i.waterMl)} of ${litres(i.waterGoalMl)} litres`,
    },
    {
      key: 'sleep',
      area: 'sleep',
      value: night === undefined ? '' : night === null ? 'Not set' : formatDurationShort(night),
      label: 'Sleep',
      action: i.isToday && night === null ? 'sleep' : null,
      spoken: night === undefined ? 'Sleep' : `Sleep: ${night === null ? 'not set' : spokenDuration(night)}`,
    },
    {
      key: 'training',
      area: 'training',
      value: i.workout.value,
      label: 'Workout',
      action: i.isToday && i.isTraining ? (i.workoutInProgress ? 'resume' : 'start') : null,
      spoken: `Workout: ${i.workout.spoken}`,
    },
  ]
}
