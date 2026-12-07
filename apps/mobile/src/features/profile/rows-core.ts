import type { TrainingExperience } from '@nutai/goals'
import { MAX_HEIGHT_CM, MIN_HEIGHT_CM } from '../../onboarding/plan-core'

const DAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'] as const
const CM_PER_IN = 2.54
const MS_PER_DAY = 86_400_000
const kcal = (n: number) => Math.round(n).toLocaleString('en-US')
const signed = (n: number) => `${n < 0 ? '-' : '+'}${kcal(Math.abs(n))}`

/** Weekday numbers are 0 = Sunday .. 6 = Saturday; shown Monday first. */
function dayNames(days: readonly number[]): string[] {
  const set = new Set(days)
  return [1, 2, 3, 4, 5, 6, 0].filter((d) => set.has(d)).map((d) => DAY_NAMES[d]!)
}

export function weekdaysText(days: readonly number[]): string {
  const names = dayNames(days)
  if (names.length === 0) return 'Not set'
  return names.length === 7 ? 'Every day' : names.join(' ')
}

export function weekdaysList(days: readonly number[]): string {
  const names = dayNames(days)
  if (names.length === 0) return 'Not set'
  return names.length === 7 ? 'Every day' : names.join(', ')
}

export function trainingText(days: readonly number[], experience: TrainingExperience): string {
  return `${weekdaysText(days)} · ${experience.charAt(0).toUpperCase()}${experience.slice(1)}`
}

export function heightText(heightCm: number, imperial: boolean): string {
  if (!imperial) return `${Math.round(heightCm)} cm`
  const totalIn = Math.round(heightCm / CM_PER_IN)
  return `${Math.floor(totalIn / 12)} ft ${totalIn % 12} in`
}

export function bodyText(heightCm: number | null, age: number, imperial: boolean): string {
  const years = `${age} years`
  return heightCm == null ? years : `${heightText(heightCm, imperial)} · ${years}`
}

const parseField = (s: string): number | null => (/^\d+(\.\d+)?$/.test(s.trim()) ? Number(s) : null)

export function heightFromFields(imperial: boolean, a: string, b: string): number | null {
  let cm: number | null
  if (imperial) {
    const ft = parseField(a)
    const inches = b.trim() === '' ? 0 : parseField(b)
    cm = ft == null || inches == null ? null : (ft * 12 + inches) * CM_PER_IN
  } else {
    cm = parseField(a)
  }
  return cm != null && cm >= MIN_HEIGHT_CM && cm <= MAX_HEIGHT_CM ? cm : null
}

export function exportedText(atMs: number | null, nowMs: number): string {
  if (atMs == null) return 'No backup yet'
  const at = new Date(atMs)
  const midnight = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()
  const daysAgo = Math.round((midnight(new Date(nowMs)) - midnight(at)) / MS_PER_DAY)
  if (daysAgo <= 0) return 'Exported today'
  if (daysAgo <= 6) return `Exported ${DAY_NAMES[at.getDay()]}`
  return `Exported ${at.getDate()} ${MONTHS[at.getMonth()]}`
}

export function shiftText(baseKcal: number, trainingKcal: number, restKcal: number): string {
  return `Training days ${signed(trainingKcal - baseKcal)} kcal, rest days ${signed(restKcal - baseKcal)}, same weekly total`
}

export function eatMoreLine(d: {
  weekdays: readonly number[]
  eatMore: boolean
  baseKcal: number | null
  trainingKcal: number | null
  restKcal: number | null
}): string {
  const count = new Set(d.weekdays).size
  if (count === 0) return 'Pick your training days first'
  if (count === 7) return 'Every day is a training day, so nothing shifts'
  if (d.baseKcal == null) return 'Pick your training days first'
  if (d.eatMore && d.trainingKcal != null && d.restKcal != null) return shiftText(d.baseKcal, d.trainingKcal, d.restKcal)
  return `Off: the same ${kcal(d.baseKcal)} kcal every day`
}

export const onOff = (v: boolean): 'On' | 'Off' => (v ? 'On' : 'Off')
