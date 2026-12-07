import type { DbAdapter } from '@nutai/db-adapter'
import { addDays } from '../../data/today-core'
import { dayNumber } from '../game/quests-core'
import { weekStart } from '../game/progress-core'
import { REGIONS, REGION_NAMES, musclesOf, type CustomMuscles, type Region } from './muscles'
import { savedExercises, type WorkoutDraft, type WorkoutExercise, type WorkoutSet } from './workout-core'

export interface LiftDay {
  date: string
  exercise: string
  sets: number
}
export type RegionSets = Partial<Record<Region, number>>
export type Step = 0 | 1 | 2 | 3 | 4 | 5

/** 1 per set on a primary muscle, 0.5 per set on a secondary one; adductors and unknown lifts add nothing. */
export function effectiveByDay(days: readonly LiftDay[], custom: CustomMuscles): Map<string, RegionSets> {
  const out = new Map<string, RegionSets>()
  for (const { date, exercise, sets } of days) {
    const m = musclesOf(exercise, custom)
    if (!m) continue
    const day = out.get(date) ?? {}
    for (const r of m.primary) day[r] = (day[r] ?? 0) + sets
    for (const r of m.secondary) if (r !== 'adductors') day[r] = (day[r] ?? 0) + sets / 2
    out.set(date, day)
  }
  return out
}

export function daysSinceTrained(eff: Map<string, RegionSets>, today: string): Record<Region, number | null> {
  const last = {} as Record<Region, string | null>
  for (const r of REGIONS) last[r] = null
  for (const [date, sets] of eff) {
    if (date > today) continue
    for (const r of REGIONS) if ((sets[r] ?? 0) >= 2 && (last[r] === null || date > last[r]!)) last[r] = date
  }
  const out = {} as Record<Region, number | null>
  for (const r of REGIONS) out[r] = last[r] === null ? null : dayNumber(today) - dayNumber(last[r]!)
  return out
}

export function lastStep(days: number | null): Step {
  if (days === null || days >= 14) return 0
  if (days >= 7) return 1
  if (days >= 4) return 2
  if (days >= 3) return 3
  if (days >= 2) return 4
  return 5
}

export function weekStep(sets: number): Step {
  if (sets >= 15) return 5
  if (sets >= 10) return 4
  if (sets >= 7) return 3
  if (sets >= 4) return 2
  return sets > 0 ? 1 : 0
}

/** Effective sets from this week's Monday through Monday + uptoIndex (default: through today). Never past today. */
export function weekSets(eff: Map<string, RegionSets>, today: string, uptoIndex?: number): RegionSets {
  const start = weekStart(today)
  const upto = uptoIndex === undefined ? today : addDays(start, Math.max(0, uptoIndex))
  const end = upto < today ? upto : today
  const out: RegionSets = {}
  for (const [date, sets] of eff) {
    if (date < start || date > end) continue
    for (const r of REGIONS) if (sets[r]) out[r] = (out[r] ?? 0) + sets[r]!
  }
  return out
}

/** "1 set", "6 sets", "4.5 sets": one decimal only when there is a half. */
export function setsText(n: number): string {
  return `${(Math.round(n * 10) / 10).toLocaleString('en-US')} ${n === 1 ? 'set' : 'sets'}`
}

/** One muscle's sets this week (Monday to today) by lift, in logged order: "Bench Press ½ × 4 = 2 sets" for a helper. */
export function weekLifts(history: MuscleHistory, region: Region, today: string, custom: CustomMuscles): { text: string; sets: number }[] {
  const start = weekStart(today)
  const by = new Map<string, { name: string; sets: number; helper: boolean }>()
  for (const { date, exercise, sets } of history.days) {
    if (date < start || date > today) continue
    const m = musclesOf(exercise, custom)
    const helper = !m?.primary.includes(region) && (m?.secondary.includes(region) ?? false)
    if (!m?.primary.includes(region) && !helper) continue
    const key = exercise.trim().toLowerCase()
    const lift = by.get(key) ?? { name: exercise, sets: 0, helper }
    lift.sets += sets
    by.set(key, lift)
  }
  return [...by.values()].map(({ name, sets, helper }) =>
    helper ? { text: `${name} ½ × ${sets} = ${setsText(sets / 2)}`, sets: sets / 2 } : { text: `${name} ${setsText(sets)}`, sets },
  )
}

export interface Rested {
  region: Region
  days: number
}

export function restedLongest(
  since: Record<Region, number | null>,
  firstDate: string | null,
  today: string,
  hidden: readonly Region[],
): Rested[] {
  if (firstDate === null || firstDate > addDays(today, -14)) return []
  return REGIONS.filter((r) => !hidden.includes(r))
    .map((region) => ({ region, days: since[region] }))
    .filter((x): x is Rested => x.days !== null && x.days > 0 && x.days <= 30)
    .sort((a, b) => b.days - a.days) // stable: ties keep REGIONS order
}

export function restedText(list: readonly Rested[]): string {
  const shown = list.slice(0, 3).map((x) => `${REGION_NAMES[x.region]} ${x.days} d`).join(' · ')
  return list.length > 3 ? `${shown} and ${list.length - 3} more` : shown
}

export function ago(days: number | null): string {
  if (days === null) return 'not trained yet'
  if (days === 0) return 'today'
  return days === 1 ? '1 day ago' : `${days} days ago`
}

export interface MuscleHistory {
  days: LiftDay[]
  /** Keyed by lower-case lift name: the top set of that lift's latest session in the window. */
  lastTop: ReadonlyMap<string, WorkoutSet>
  /** The first day any lifting set was logged, ever; null when there is none. */
  firstDate: string | null
}

/** The open workout's own step per muscle: one effective set is one step, up to 5. */
export function sessionSteps(exercises: readonly WorkoutExercise[], custom: CustomMuscles): Record<Region, Step> {
  const eff = effectiveByDay(
    exercises.map((e) => ({ date: 'session', exercise: e.name, sets: e.sets.length })),
    custom,
  ).get('session')
  const out = {} as Record<Region, Step>
  for (const r of REGIONS) out[r] = Math.min(5, Math.floor(eff?.[r] ?? 0)) as Step
  return out
}

/** More weight wins, then more reps. */
export function topSet(sets: readonly WorkoutSet[]): WorkoutSet | null {
  let top: WorkoutSet | null = null
  for (const s of sets) if (!top || beats(s, top)) top = s
  return top
}

export function beats(set: WorkoutSet, top: WorkoutSet | null): boolean {
  return top !== null && (set.weightKg > top.weightKg || (set.weightKg === top.weightKg && set.reps > top.reps))
}

/** The muscles the Finish screen fills: trained in this workout and at 2 effective sets or more today, in REGIONS order. */
export function finishFill(todayBefore: RegionSets, thisWorkout: RegionSets): Region[] {
  return REGIONS.filter((r) => (thisWorkout[r] ?? 0) > 0 && (todayBefore[r] ?? 0) + thisWorkout[r]! >= 2)
}

export const MILESTONES = [1, 10, 25, 50, 100]
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

/** "Workout 1." or "Workout 10. Since 3 Mar." on a milestone; null otherwise. English months whatever the locale. */
export function milestoneLine(count: number, firstDate: string): string | null {
  if (!MILESTONES.includes(count)) return null
  if (count === 1) return 'Workout 1.'
  const [, month, day] = firstDate.split('-').map(Number)
  return `Workout ${count.toLocaleString('en-US')}. Since ${day} ${MONTHS[month! - 1]}.`
}

/** Every lifting session ever (entries with sets; a typed Run is not one) and the day of the first. */
export async function liftingSessionsCore(h: DbAdapter): Promise<{ count: number; firstDate: string | null }> {
  const row = await h.get<{ n: number; d: string | null }>(
    'SELECT COUNT(*) AS n, MIN(e.local_date) AS d FROM exercise_entries e WHERE EXISTS (SELECT 1 FROM workout_sets s WHERE s.exercise_entry_id = e.id)',
  )
  return { count: row?.n ?? 0, firstDate: row?.d ?? null }
}

/** The 30 days up to and including today, as per-day set counts per lift. */
export async function muscleHistoryCore(h: DbAdapter, today: string): Promise<MuscleHistory> {
  const rows = await h.all<{ local_date: string; exercise: string; exercise_entry_id: number; reps: number; weight_kg: number }>(
    `SELECT e.local_date, s.exercise, s.exercise_entry_id, s.reps, s.weight_kg
     FROM workout_sets s JOIN exercise_entries e ON e.id = s.exercise_entry_id
     WHERE e.local_date >= ? AND e.local_date <= ?
     ORDER BY s.logged_at, e.id, s.exercise_order, s.set_order`,
    [addDays(today, -30), today],
  )
  const days = new Map<string, LiftDay>()
  const latest = new Map<string, { entry: number; sets: WorkoutSet[] }>()
  for (const r of rows) {
    const key = `${r.local_date}\n${r.exercise.toLowerCase()}`
    const day = days.get(key)
    if (day) day.sets++
    else days.set(key, { date: r.local_date, exercise: r.exercise, sets: 1 })
    const lift = r.exercise.toLowerCase()
    let cur = latest.get(lift)
    if (!cur || cur.entry !== r.exercise_entry_id) latest.set(lift, (cur = { entry: r.exercise_entry_id, sets: [] }))
    cur.sets.push({ reps: r.reps, weightKg: r.weight_kg })
  }
  const lastTop = new Map<string, WorkoutSet>()
  for (const [lift, { sets }] of latest) lastTop.set(lift, topSet(sets)!)
  const first = await h.get<{ d: string | null }>(
    'SELECT MIN(e.local_date) AS d FROM exercise_entries e WHERE EXISTS (SELECT 1 FROM workout_sets s WHERE s.exercise_entry_id = e.id)',
  )
  return { days: [...days.values()], lastTop, firstDate: first?.d ?? null }
}

/** The open workout's saved sets count as today, even when it was started before midnight. */
export function withDraftSets(history: MuscleHistory, draft: WorkoutDraft | null | undefined, today: string): MuscleHistory {
  if (!draft) return history
  const extra = savedExercises(draft).map((e): LiftDay => ({ date: today, exercise: e.name, sets: e.sets.length }))
  return extra.length === 0 ? history : { ...history, days: [...history.days, ...extra] }
}

export interface MuscleSettings {
  custom: CustomMuscles
  hidden: Region[]
}

export const MUSCLE_SETTINGS_KEY = 'workout.muscles'

const isRegion = (v: unknown): v is Region => typeof v === 'string' && (REGIONS as readonly string[]).includes(v)
const regionList = (v: unknown): Region[] => (Array.isArray(v) ? [...new Set(v.filter(isRegion))] : [])

/** Reads the stored settings. Corrupt or foreign values read as no custom muscles and nothing hidden. */
export function parseMuscleSettings(json: string): MuscleSettings {
  let raw: unknown
  try {
    raw = JSON.parse(json)
  } catch {
    return { custom: {}, hidden: [] }
  }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return { custom: {}, hidden: [] }
  const r = raw as Record<string, unknown>
  const entries: [string, { primary: Region[]; secondary: Region[] }][] = []
  if (typeof r.custom === 'object' && r.custom !== null && !Array.isArray(r.custom)) {
    for (const [name, v] of Object.entries(r.custom)) {
      if (typeof v !== 'object' || v === null) continue
      const { primary, secondary } = v as Record<string, unknown>
      const p = regionList(primary)
      if (p.length > 0) entries.push([name.trim().toLowerCase(), { primary: p, secondary: regionList(secondary) }])
    }
  }
  // fromEntries defines own properties, so a key like "__proto__" cannot reach the prototype.
  return { custom: Object.fromEntries(entries), hidden: regionList(r.hidden) }
}
