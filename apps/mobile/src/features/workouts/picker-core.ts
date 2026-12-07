import type { Units } from '../../data/preferences-core'
import { ago, type MuscleHistory } from './muscle-map-core'
import { LIFT_MUSCLES, REGIONS, REGION_NAMES, musclesOf, type CustomMuscles, type DeltHead, type Region } from './muscles'
import { customExerciseName, formatWeight, searchExercises, type WorkoutSet } from './workout-core'

/** The muscle picker's list logic. Pure data: no React Native or Expo imports. */

export interface PickerRow {
  name: string
  sub: string
  inWorkout: boolean
}
export interface PickerSection {
  region: Region
  header: string
  groups: { title: string | null; rows: PickerRow[] }[]
}

export const panelHeading = (n: number): string => `${n.toLocaleString()} ${n === 1 ? 'Muscle' : 'Muscles'}`
export const addLabel = (n: number): string => `Add ${n.toLocaleString()} ${n === 1 ? 'Exercise' : 'Exercises'}`

/** "Last: 60 kg × 8"; empty when the lift has no history. weightKg 0 reads as Bodyweight. */
export function lastLine(top: WorkoutSet | undefined, units: Units): string {
  return top ? `Last: ${formatWeight(top.weightKg, units)} × ${top.reps.toLocaleString()}` : ''
}

export function titleCase(name: string): string {
  return name
    .trim()
    .replace(/\s+/g, ' ')
    .split(' ')
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(' ')
}

const HEADS: readonly DeltHead[] = ['Front', 'Side', 'Rear']

export function panelSections(
  regions: readonly Region[],
  history: MuscleHistory,
  since: Record<Region, number | null>,
  inWorkout: ReadonlySet<string>,
  units: Units,
  custom: CustomMuscles,
): PickerSection[] {
  const lifts = [...Object.keys(LIFT_MUSCLES), ...Object.keys(custom).map(titleCase)]
  const info = lifts.map((name) => ({ name, key: name.toLowerCase(), m: musclesOf(name, custom) }))
  const placed = new Set<string>()
  const row = (key: string, name: string): PickerRow => ({
    name,
    sub: lastLine(history.lastTop.get(key), units),
    inWorkout: inWorkout.has(key),
  })
  // Lifts with history first; sort is stable, so table order holds inside each half.
  const rows = (list: typeof info): PickerRow[] =>
    [...list.filter((l) => history.lastTop.has(l.key)), ...list.filter((l) => !history.lastTop.has(l.key))].map((l) =>
      row(l.key, l.name),
    )

  // First pass: every lift goes under the first picked region it mainly trains.
  const mainOf = new Map<Region, typeof info>()
  for (const region of regions) {
    const main = info.filter((l) => !placed.has(l.key) && l.m?.primary.includes(region))
    main.forEach((l) => placed.add(l.key))
    mainOf.set(region, main)
  }

  return regions.map((region) => {
    const main = mainOf.get(region) ?? []
    const groups: PickerSection['groups'] = []
    if (region === 'shoulders') {
      for (const head of HEADS) groups.push({ title: head, rows: rows(main.filter((l) => l.m?.head === head)) })
      groups.push({ title: null, rows: rows(main.filter((l) => !l.m?.head)) })
    } else {
      groups.push({ title: null, rows: rows(main) })
    }
    const also = info.filter((l) => !placed.has(l.key) && (l.m?.secondary as readonly string[] | undefined)?.includes(region))
    also.forEach((l) => placed.add(l.key))
    groups.push({ title: 'Also trains this', rows: rows(also) })
    return {
      region,
      header: `${REGION_NAMES[region]} · ${since[region] === null ? ago(null) : `last trained ${ago(since[region])}`}`,
      groups: groups.filter((g) => g.rows.length > 0),
    }
  })
}

export const SYNONYMS: Record<string, readonly Region[]> = {
  legs: ['quads', 'hamstrings', 'glutes', 'calves'],
  arms: ['biceps', 'triceps', 'forearms'],
  core: ['abs'],
  abs: ['abs'],
  pecs: ['chest'],
  delts: ['shoulders'],
  back: ['upperBack', 'lats', 'lowerBack'],
}

export function musclesForQuery(q: string): Region[] {
  const s = q.trim().toLowerCase()
  if (Object.hasOwn(SYNONYMS, s)) return [...SYNONYMS[s]]
  if (s.length < 3) return []
  const hit = new Set<Region>()
  for (const [word, rs] of Object.entries(SYNONYMS)) if (word.startsWith(s)) rs.forEach((r) => hit.add(r))
  for (const r of REGIONS) if (REGION_NAMES[r].toLowerCase().split(' ').some((w) => w.startsWith(s))) hit.add(r)
  return REGIONS.filter((r) => hit.has(r))
}

export interface SearchResults {
  /** Lifts for the muscle words ("legs"), grouped by muscle as in the panel. */
  sections: PickerSection[]
  /** Name matches not already shown above. */
  others: PickerRow[]
  /** What was typed, offered as a new lift; null when a shown lift has that name. */
  typed: string | null
}

/** Search: each lift shows once, under its muscle first, then as an "Other matches" name match. */
export function searchResults(
  query: string,
  recent: readonly string[],
  history: MuscleHistory,
  since: Record<Region, number | null>,
  inWorkout: ReadonlySet<string>,
  units: Units,
  custom: CustomMuscles,
): SearchResults {
  const sections = panelSections(musclesForQuery(query), history, since, inWorkout, units, custom)
  const shown = new Set(sections.flatMap((s) => s.groups.flatMap((g) => g.rows.map((r) => r.name.toLowerCase()))))
  const matches = searchExercises(query, recent)
  const others = matches
    .filter((m) => !shown.has(m.name.toLowerCase()))
    .map((m) => {
      const key = m.name.toLowerCase()
      return { name: m.name, sub: lastLine(history.lastTop.get(key), units) || (m.group ?? ''), inWorkout: inWorkout.has(key) }
    })
  const typed = customExerciseName(query, matches)
  return { sections, others, typed: typed && !shown.has(typed.toLowerCase()) ? typed : null }
}

/** The custom lift's muscles: up to 2, the first is the main one; a third tap replaces the second. */
export function chooseMuscle(chosen: readonly Region[], r: Region): Region[] {
  if (chosen.includes(r)) return chosen.filter((x) => x !== r)
  return chosen.length < 2 ? [...chosen, r] : [chosen[0], r]
}

const KEYWORDS: Record<string, Region> = {
  'leg curl': 'hamstrings', 'leg press': 'quads', 'shoulder press': 'shoulders', 'overhead press': 'shoulders', 'leg extension': 'quads', 'back extension': 'lowerBack', 'leg raise': 'abs', 'calf raise': 'calves', 'hip thrust': 'glutes',
  curl: 'biceps', raise: 'shoulders', press: 'chest', fly: 'chest', row: 'upperBack', pulldown: 'lats', 'pull up': 'lats', 'chin up': 'lats',
  squat: 'quads', lunge: 'quads', deadlift: 'hamstrings', extension: 'triceps', pushdown: 'triceps', kickback: 'triceps', crunch: 'abs', plank: 'abs',
  shrug: 'traps', thrust: 'glutes', bridge: 'glutes', wrist: 'forearms', calf: 'calves', chest: 'chest', shoulder: 'shoulders', delt: 'shoulders',
  bicep: 'biceps', tricep: 'triceps', glute: 'glutes', lat: 'lats', ab: 'abs', quad: 'quads', hamstring: 'hamstrings', trap: 'traps',
}

/** The longest keyword in the name wins; plurals count. */
export function guessMuscle(name: string): Region | null {
  const words = ` ${name.toLowerCase().replace(/[^a-z ]/g, ' ')} `
  const kw = Object.keys(KEYWORDS)
    .filter((k) => new RegExp(`\\b${k}s?\\b`).test(words))
    .sort((a, b) => b.length - a.length)[0]
  return kw ? KEYWORDS[kw] : null
}

export const recentChips = (recent: readonly string[], inWorkout: ReadonlySet<string>): { name: string; added: boolean }[] =>
  recent.slice(0, 4).map((name) => ({ name, added: inWorkout.has(name.toLowerCase()) }))
