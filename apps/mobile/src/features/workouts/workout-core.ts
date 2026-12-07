import type { DbAdapter } from '@nutai/db-adapter'
import { LB_PER_KG } from '@nutai/goals'
import { localDate } from '../../data/date-utils'
import type { Units } from '../../data/preferences-core'
import { exerciseKcal } from '../../exercise/met'
import { EXERCISES, type ExerciseGroup } from './exercises'

/**
 * Lifting in detail: the barbell's arithmetic, the workout in progress, and the table behind a
 * saved session. ZERO React Native imports, so all of it is tested under Node against the real schema.
 *
 * A session is one exercise_entries row (the name, the minutes, the energy) and its workout_sets
 * rows. Weights are stored in kg and shown in the person's unit.
 */

// ---------------------------------------------------------------------------
// The barbell
// ---------------------------------------------------------------------------

export const KG_PLATES: readonly number[] = [25, 20, 15, 10, 5, 2.5, 1.25]

export interface PlateLoad {
  /** The plates on ONE side, biggest first. */
  plates: number[]
  /** What the plates cannot make, of the TOTAL (both sides together). */
  leftoverKg: number
  /** The weight is under the bar's own: nothing is loaded and the bar is drawn empty. */
  belowBar: boolean
}

/** The plates for one side of a barbell, biggest first. Any unit works when the bar and plates share it. */
export function platesPerSide(totalKg: number, barKg = 20, plates: readonly number[] = KG_PLATES): PlateLoad {
  if (!(totalKg >= barKg)) return { plates: [], leftoverKg: 0, belowBar: true }
  // Whole grams: 1.25 and 2.5 plates must not drift in floating point.
  let left = Math.round(((totalKg - barKg) / 2) * 1000)
  const loaded: number[] = []
  for (const plate of plates) {
    const g = Math.round(plate * 1000)
    while (g > 0 && left >= g) {
      loaded.push(plate)
      left -= g
    }
  }
  return { plates: loaded, leftoverKg: (left * 2) / 1000, belowBar: false }
}

/**
 * A plate's drawn size in dp, by its rank among the gym's plates, so every size is told apart at a
 * glance: 16 thick and 88 tall for the biggest, down to 10 thick and 40 tall for the smallest.
 */
export function plateSize(plate: number, plates: readonly number[]): { w: number; h: number } {
  const rank = Math.max(0, plates.indexOf(plate))
  const t = plates.length > 1 ? 1 - rank / (plates.length - 1) : 1
  return { w: 10 + 6 * t, h: 40 + 48 * t }
}

// ---------------------------------------------------------------------------
// Weights in the person's unit
// ---------------------------------------------------------------------------

export interface WeightScale {
  unit: 'kg' | 'lb'
  /** The bar's own weight, and the plates a gym has, in this unit. */
  bar: number
  plates: readonly number[]
  /** One step of the ruler: the smallest change a pair of common plates makes. */
  step: number
  max: number
}

/** The ruler and the barbell for each unit preference (Profile, Units). */
export const WEIGHT_SCALE: Record<Units, WeightScale> = {
  metric: { unit: 'kg', bar: 20, plates: KG_PLATES, step: 2.5, max: 300 },
  imperial: { unit: 'lb', bar: 45, plates: [45, 35, 25, 10, 5, 2.5], step: 5, max: 660 },
}

/** The nearest step of the ruler, never below zero. */
export function snapWeight(value: number, step: number): number {
  return Math.max(0, Number((Math.round(value / step) * step).toFixed(2)))
}

/**
 * The weight after the ruler reports the step it sits on. A typed weight is kept exactly while the
 * ruler only rests on its nearest step; a drag to any other step takes that step.
 */
export function weightFromRuler(current: number, rulerValue: number, step: number): number {
  return snapWeight(current, step) === rulerValue ? current : rulerValue
}

/** A stored weight as the number to show: kg to two places, pounds to one. */
export function toDisplayWeight(kg: number, units: Units): number {
  return units === 'imperial' ? Math.round(kg * LB_PER_KG * 10) / 10 : Math.round(kg * 100) / 100
}

/** A shown weight as kg to store. Grams are kept, so pounds come back as the same pounds. */
export function fromDisplayWeight(value: number, units: Units): number {
  return units === 'imperial' ? Math.round((value / LB_PER_KG) * 1000) / 1000 : value
}

/** "80 kg", "135 lb", and "Bodyweight" for no added weight. */
export function formatWeight(kg: number, units: Units): string {
  const shown = toDisplayWeight(kg, units)
  return shown > 0 ? `${shown.toLocaleString()} ${WEIGHT_SCALE[units].unit}` : 'Bodyweight'
}

// ---------------------------------------------------------------------------
// A session
// ---------------------------------------------------------------------------

export interface WorkoutSet {
  reps: number
  weightKg: number
}

export interface WorkoutExercise {
  name: string
  sets: WorkoutSet[]
}

export interface SessionSummary {
  exercises: number
  sets: number
  /** Reps times weight, added up over every set. */
  volumeKg: number
}

/** The totals of a session. An exercise with no sets is not counted. */
export function sessionSummary(exercises: readonly WorkoutExercise[]): SessionSummary {
  const done = exercises.filter((e) => e.sets.length > 0)
  const sets = done.flatMap((e) => e.sets)
  return { exercises: done.length, sets: sets.length, volumeKg: sets.reduce((a, s) => a + s.reps * s.weightKg, 0) }
}

/** The total lifted, "4,320 kg". Null when no set added weight. */
export function formatVolume(volumeKg: number, units: Units): string | null {
  const shown = Math.round(units === 'imperial' ? volumeKg * LB_PER_KG : volumeKg)
  return shown > 0 ? `${shown.toLocaleString()} ${WEIGHT_SCALE[units].unit}` : null
}

const count = (n: number, one: string, many: string) => `${n.toLocaleString()} ${n === 1 ? one : many}`

/** "45 min · 5 exercises · 16 sets". The length is left out when it was not recorded. */
export function sessionLine(s: { durationMin: number | null; exercises: number; sets: number }): string {
  return [
    ...(s.durationMin != null ? [`${s.durationMin.toLocaleString()} min`] : []),
    count(s.exercises, 'exercise', 'exercises'),
    count(s.sets, 'set', 'sets'),
  ].join(' · ')
}

/** "This week: 3 sessions": the Workouts tab's one line under the week strip. */
export function weekLine(sessions: number): string {
  return `This week: ${sessions === 0 ? 'no sessions' : count(sessions, 'session', 'sessions')}`
}

/** The Workouts tab's big card: resume the workout in progress, or start one. A workout with nothing added is started again. */
export function startCard(draft: Pick<WorkoutDraft, 'name' | 'exercises'> | null): { value: string; label: string; spoken: string } {
  const n = draft?.exercises.length ?? 0
  if (!draft || n === 0) return { value: 'Start Workout', label: 'Log each set as you go', spoken: 'Start Workout' }
  const label = `${draft.name} · ${count(n, 'exercise', 'exercises')} so far`
  return { value: 'Resume Workout', label, spoken: `Resume Workout, ${label.replace(' · ', ', ')}` }
}

/** "Last time: 80 kg, 8 / 8 / 7", or each set when the weight changed. Null with no history. */
export function lastTimeLine(sets: readonly WorkoutSet[], units: Units): string | null {
  const first = sets[0]
  if (!first) return null
  const oneWeight = sets.every((s) => s.weightKg === first.weightKg)
  return oneWeight
    ? `Last time: ${formatWeight(first.weightKg, units)}, ${sets.map((s) => s.reps.toLocaleString()).join(' / ')}`
    : `Last time: ${sets.map((s) => `${s.reps.toLocaleString()} at ${formatWeight(s.weightKg, units)}`).join(', ')}`
}

// ---------------------------------------------------------------------------
// Names and search
// ---------------------------------------------------------------------------

const NAME_MAX = 40

/** A typed name as it is stored: trimmed, single spaces, and a long dash written as a hyphen. */
export function cleanName(text: string): string {
  return text
    .replace(/[\u2012-\u2015]/g, '-')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, NAME_MAX)
    .trim()
}

export interface ExerciseMatch {
  name: string
  /** Null for an exercise the person named themselves. */
  group: ExerciseGroup | null
  recent: boolean
}

/**
 * The exercises for a search: the person's recently used ones first, then the built-in list.
 * Every word of the search must be in the name, whatever the case; names where each word of the
 * search starts a word come before names that only hold it. An empty search lists everything.
 */
export function searchExercises(query: string, recent: readonly string[]): ExerciseMatch[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean)
  const groupOf = new Map(EXERCISES.map((e) => [e.name.toLowerCase(), e.group]))
  const seen = new Set<string>()
  const all: ExerciseMatch[] = []
  for (const m of [
    ...recent.map((name) => ({ name, group: groupOf.get(name.toLowerCase()) ?? null, recent: true })),
    ...EXERCISES.map((e) => ({ ...e, recent: false })),
  ]) {
    const key = m.name.toLowerCase()
    if (seen.has(key) || !words.every((w) => key.includes(w))) continue
    seen.add(key)
    all.push(m)
  }
  const startsWords = (m: ExerciseMatch) => {
    const parts = m.name.toLowerCase().split(' ')
    return words.every((w) => parts.some((p) => p.startsWith(w)))
  }
  const listed = all.filter((m) => !m.recent)
  return [...all.filter((m) => m.recent), ...listed.filter(startsWords), ...listed.filter((m) => !startsWords(m))]
}

/** The name for the "Add" row: what was typed, cleaned, unless the list already has it. */
export function customExerciseName(query: string, matches: readonly ExerciseMatch[]): string | null {
  const name = cleanName(query)
  if (!name || matches.some((m) => m.name.toLowerCase() === name.toLowerCase())) return null
  return name
}

// ---------------------------------------------------------------------------
// The workout in progress
// ---------------------------------------------------------------------------

/** The names offered as chips. Anything else is a custom name. */
export const SESSION_NAMES = ['Push', 'Pull', 'Legs', 'Upper', 'Lower', 'Full Body'] as const
export const DEFAULT_SESSION_NAME = 'Workout'

export const REPS_MIN = 1
export const REPS_MAX = 50
export const MINUTES_MAX = 600
/** A set with nothing to copy from: the empty bar in the person's unit, for 8. */
export const emptyBarSet = (units: Units): WorkoutSet => ({ reps: 8, weightKg: fromDisplayWeight(WEIGHT_SCALE[units].bar, units) })
export const DEFAULT_SET: WorkoutSet = emptyBarSet('metric')

/** What a lift is done with, which decides how its weight is drawn: a loaded bar, one dumbbell, a pin stack, or the body. */
export type Equipment = 'barbell' | 'dumbbell' | 'machine' | 'bodyweight'

const MACHINE = /\b(cable|machine|smith|pulldown|pushdown|face pull|leg press|hack squat|leg extension|leg curl|calf raise|pec deck)\b/i
const BODYWEIGHT = /\b(push ?ups?|pull ?ups?|chin ?ups?|dips?|plank|crunch|hanging leg raise|back extension|ab wheel|russian twist)\b/i
const DUMBBELL = /\b(dumbbells?|db|goblet|arnold|lateral raise|front raise|rear delt|fly|hammer curl|bulgarian|lunge|kettlebell|overhead triceps)\b/i

/** By name, for the built-in lifts and typed ones alike. A cable crunch is a machine, so machines are checked first. */
export function equipmentOf(name: string): Equipment {
  if (MACHINE.test(name)) return 'machine'
  if (BODYWEIGHT.test(name)) return 'bodyweight'
  if (DUMBBELL.test(name)) return 'dumbbell'
  return 'barbell'
}

/** A first set with nothing to copy from: the empty bar, a light dumbbell, a light stack, or no added weight. */
export function startingSet(equipment: Equipment, units: Units): WorkoutSet {
  if (equipment === 'barbell') return emptyBarSet(units)
  const shown = { dumbbell: { metric: 10, imperial: 20 }, machine: { metric: 20, imperial: 40 }, bodyweight: { metric: 0, imperial: 0 } }[equipment][units]
  return { reps: 8, weightKg: fromDisplayWeight(shown, units) }
}

/** A dumbbell's colour rank, heaviest first (0), on the same tints as the plates. */
export function dumbbellTier(kg: number): number {
  const floors = [40, 30, 22.5, 15, 10, 5]
  const i = floors.findIndex((f) => kg >= f)
  return i < 0 ? floors.length : i
}

/** How many of a pin stack's plates a weight takes: at least one for any weight, never more than the stack. */
export function stackPins(weight: number, stackMax: number, plates: number): number {
  if (!(weight > 0)) return 0
  return Math.min(plates, Math.max(1, Math.round((weight / stackMax) * plates)))
}

export interface DraftSet extends WorkoutSet {
  /** The person pressed Save Set. Only saved sets are written when the workout is finished. */
  saved: boolean
}

export interface DraftExercise {
  name: string
  sets: DraftSet[]
}

export interface WorkoutDraft {
  name: string
  startedAt: number
  exercises: DraftExercise[]
  /** The one set whose editor is open. */
  open: { exercise: number; set: number } | null
}

export function newDraft(name: string, at: number): WorkoutDraft {
  return { name, startedAt: at, exercises: [], open: null }
}

/** Repeat a session: the same exercises and sets, each waiting to be saved again. */
export function draftFromSession(session: { name: string; exercises: readonly WorkoutExercise[] }, at: number): WorkoutDraft {
  return {
    ...newDraft(session.name, at),
    exercises: session.exercises.map((e) => ({ name: e.name, sets: e.sets.map((s) => ({ reps: s.reps, weightKg: s.weightKg, saved: false })) })),
  }
}

/** What a new set starts from: the set before it, else last time's first set, else the empty bar. */
export function nextSet(previous: readonly WorkoutSet[], lastTime: readonly WorkoutSet[], fallback: WorkoutSet = DEFAULT_SET): WorkoutSet {
  const from = previous[previous.length - 1] ?? lastTime[0] ?? fallback
  return { reps: from.reps, weightKg: from.weightKg }
}

/** Adds an exercise with its first set, and opens that set's editor. */
export function withExercise(d: WorkoutDraft, name: string, lastTime: readonly WorkoutSet[], fallback?: WorkoutSet): WorkoutDraft {
  return {
    ...d,
    exercises: [...d.exercises, { name, sets: [{ ...nextSet([], lastTime, fallback), saved: false }] }],
    open: { exercise: d.exercises.length, set: 0 },
  }
}

/** Adds the exercises not already in the workout (names compared lower-cased), and opens the first one added. */
export function withExercises(
  d: WorkoutDraft,
  list: readonly { name: string; lastTime: readonly WorkoutSet[]; fallback?: WorkoutSet }[],
): WorkoutDraft {
  const have = new Set(d.exercises.map((e) => e.name.toLowerCase()))
  const fresh = list.filter((x) => !have.has(x.name.toLowerCase()) && have.add(x.name.toLowerCase()))
  if (fresh.length === 0) return d
  const first = d.exercises.length
  const out = fresh.reduce((acc, x) => withExercise(acc, x.name, x.lastTime, x.fallback), d)
  return { ...out, open: { exercise: first, set: 0 } }
}

const mapExercise = (d: WorkoutDraft, exercise: number, fn: (e: DraftExercise) => DraftExercise): DraftExercise[] =>
  d.exercises.map((e, i) => (i === exercise ? fn(e) : e))

/** Add Set: a new set under an exercise, with its editor open. */
export function withSet(d: WorkoutDraft, exercise: number, lastTime: readonly WorkoutSet[]): WorkoutDraft {
  const target = d.exercises[exercise]
  if (!target) return d
  return {
    ...d,
    exercises: mapExercise(d, exercise, (e) => ({ ...e, sets: [...e.sets, { ...nextSet(e.sets, lastTime), saved: false }] })),
    open: { exercise, set: target.sets.length },
  }
}

/** Save Set: the editor's numbers become the set, and the editor closes. */
export function withSavedSet(d: WorkoutDraft, exercise: number, set: number, value: WorkoutSet): WorkoutDraft {
  return {
    ...d,
    exercises: mapExercise(d, exercise, (e) => ({
      ...e,
      sets: e.sets.map((s, i) => (i === set ? { reps: value.reps, weightKg: value.weightKg, saved: true } : s)),
    })),
    open: null,
  }
}

/** Deletes a set. An exercise left with no sets goes with it. */
export function withoutSet(d: WorkoutDraft, exercise: number, set: number): WorkoutDraft {
  return {
    ...d,
    exercises: mapExercise(d, exercise, (e) => ({ ...e, sets: e.sets.filter((_, i) => i !== set) })).filter((e) => e.sets.length > 0),
    open: null,
  }
}

/** The workout as it will be saved: saved sets only, and no exercise without one. */
export function savedExercises(d: WorkoutDraft): WorkoutExercise[] {
  return d.exercises
    .map((e) => ({ name: e.name, sets: e.sets.filter((s) => s.saved).map((s) => ({ reps: s.reps, weightKg: s.weightKg })) }))
    .filter((e) => e.sets.length > 0)
}

/** Whole minutes since the workout started. */
export function elapsedMinutes(startedAt: number, now: number): number {
  return Math.max(0, Math.floor((now - startedAt) / 60_000))
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)
const isIndex = (v: unknown): v is number => Number.isInteger(v) && (v as number) >= 0

/** Reads the stored workout in progress. Anything that is not one reads as none. */
export function parseDraft(json: string): WorkoutDraft | null {
  let raw: unknown
  try {
    raw = JSON.parse(json)
  } catch {
    return null
  }
  if (!isRecord(raw) || typeof raw.name !== 'string' || !Number.isFinite(raw.startedAt) || !Array.isArray(raw.exercises)) return null
  const exercises: DraftExercise[] = []
  for (const e of raw.exercises as unknown[]) {
    if (!isRecord(e) || typeof e.name !== 'string' || !Array.isArray(e.sets)) return null
    const sets: DraftSet[] = []
    for (const s of e.sets as unknown[]) {
      if (!isRecord(s) || !Number.isInteger(s.reps) || !Number.isFinite(s.weightKg) || typeof s.saved !== 'boolean') return null
      sets.push({ reps: s.reps as number, weightKg: s.weightKg as number, saved: s.saved })
    }
    exercises.push({ name: e.name, sets })
  }
  const o = raw.open
  const open = isRecord(o) && isIndex(o.exercise) && isIndex(o.set) && exercises[o.exercise]?.sets[o.set] ? { exercise: o.exercise, set: o.set } : null
  return { name: raw.name, startedAt: raw.startedAt as number, exercises, open }
}

// ---------------------------------------------------------------------------
// The database
// ---------------------------------------------------------------------------

export interface SaveWorkoutInput {
  name: string
  minutes: number
  exercises: readonly WorkoutExercise[]
  /** When it is logged: the day it lands on and the time shown beside it. */
  at: number
}

/**
 * Writes a lifting session in one transaction and returns its id. The energy is the app's weight
 * lifting figure at medium intensity for the minutes and the person's weight (exercise/met.ts).
 * Throws, with nothing written, on a workout with no sets or a number that cannot be real.
 */
export async function saveWorkoutCore(h: DbAdapter, input: SaveWorkoutInput, weightKg: number): Promise<number> {
  const minutes = Math.round(input.minutes)
  const exercises = input.exercises.filter((e) => e.sets.length > 0)
  const sets = exercises.flatMap((e) => e.sets)
  if (sets.length === 0) throw new Error('A workout needs at least one set.')
  if (!(minutes >= 1 && minutes <= MINUTES_MAX)) throw new Error(`A workout is 1 to ${MINUTES_MAX} minutes.`)
  if (!sets.every((s) => Number.isInteger(s.reps) && s.reps >= REPS_MIN && Number.isFinite(s.weightKg) && s.weightKg >= 0)) {
    throw new Error('A set needs at least 1 rep and a weight of 0 or more.')
  }
  return h.transaction(async (tx) => {
    // 'manual', as every workout typed in here is: the Health reader never counts it twice.
    const { lastInsertRowId } = await tx.run(
      `INSERT INTO exercise_entries (local_date, name, kcal, provenance, external_id, logged_at, duration_min)
       VALUES (?,?,?,'manual',NULL,?,?)`,
      [localDate(input.at), cleanName(input.name) || DEFAULT_SESSION_NAME, exerciseKcal('weights', 'medium', weightKg, minutes), input.at, minutes],
    )
    const id = Number(lastInsertRowId)
    for (const [exerciseOrder, e] of exercises.entries()) {
      for (const [setOrder, s] of e.sets.entries()) {
        await tx.run(
          `INSERT INTO workout_sets (exercise_entry_id, exercise, exercise_order, set_order, reps, weight_kg, logged_at)
           VALUES (?,?,?,?,?,?,?)`,
          [id, cleanName(e.name) || 'Exercise', exerciseOrder, setOrder, s.reps, s.weightKg, input.at],
        )
      }
    }
    return id
  })
}

export interface WorkoutDetail {
  id: number
  name: string
  date: string
  loggedAt: number
  kcal: number
  durationMin: number | null
  exercises: WorkoutExercise[]
}

/** One workout with its exercises and sets in the order they were done. Null when it is gone. */
export async function workoutDetailCore(h: DbAdapter, entryId: number): Promise<WorkoutDetail | null> {
  const row = await h.get<{ id: number; name: string; local_date: string; logged_at: number; kcal: number; duration_min: number | null }>(
    'SELECT id, name, local_date, logged_at, kcal, duration_min FROM exercise_entries WHERE id = ?',
    [entryId],
  )
  if (!row) return null
  const sets = await h.all<{ exercise: string; exercise_order: number; reps: number; weight_kg: number }>(
    'SELECT exercise, exercise_order, reps, weight_kg FROM workout_sets WHERE exercise_entry_id = ? ORDER BY exercise_order, set_order, id',
    [entryId],
  )
  const exercises: WorkoutExercise[] = []
  let order: number | null = null
  for (const s of sets) {
    if (s.exercise_order !== order) {
      order = s.exercise_order
      exercises.push({ name: s.exercise, sets: [] })
    }
    exercises[exercises.length - 1]!.sets.push({ reps: s.reps, weightKg: s.weight_kg })
  }
  return { id: row.id, name: row.name, date: row.local_date, loggedAt: row.logged_at, kcal: row.kcal, durationMin: row.duration_min, exercises }
}

/** The sets of the most recent session that had this exercise: the "Last time" line and a first set's start. */
export async function lastSetsForCore(h: DbAdapter, exercise: string): Promise<WorkoutSet[]> {
  const rows = await h.all<{ reps: number; weight_kg: number }>(
    `SELECT reps, weight_kg FROM workout_sets
      WHERE exercise = ? COLLATE NOCASE
        AND exercise_entry_id = (
          SELECT s.exercise_entry_id FROM workout_sets s JOIN exercise_entries e ON e.id = s.exercise_entry_id
           WHERE s.exercise = ? COLLATE NOCASE ORDER BY e.logged_at DESC, e.id DESC LIMIT 1)
      ORDER BY exercise_order, set_order, id`,
    [exercise, exercise],
  )
  return rows.map((r) => ({ reps: r.reps, weightKg: r.weight_kg }))
}

/** The most recent lifting session, of any name or of the one given: what "Repeat Last" repeats. */
export async function lastSessionNamedCore(h: DbAdapter, name?: string): Promise<{ id: number; name: string } | null> {
  return h.get<{ id: number; name: string }>(
    `SELECT e.id, e.name FROM exercise_entries e
      WHERE EXISTS (SELECT 1 FROM workout_sets s WHERE s.exercise_entry_id = e.id)
        ${name === undefined ? '' : 'AND e.name = ? COLLATE NOCASE'}
      ORDER BY e.logged_at DESC, e.id DESC LIMIT 1`,
    name === undefined ? [] : [name],
  )
}

/** The exercises used most recently, each once: the top of the exercise search. */
export async function recentExercisesCore(h: DbAdapter, limit = 8): Promise<string[]> {
  const rows = await h.all<{ exercise: string }>(
    // Within one session, the exercise done first is listed first.
    `SELECT s.exercise FROM workout_sets s JOIN exercise_entries e ON e.id = s.exercise_entry_id
      GROUP BY s.exercise COLLATE NOCASE
      ORDER BY MAX(e.logged_at) DESC, MAX(s.id) ASC LIMIT ?`,
    [limit],
  )
  return rows.map((r) => r.exercise)
}
