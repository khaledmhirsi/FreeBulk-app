import { describe, expect, it } from 'vitest'
import type { MuscleHistory } from './muscle-map-core'
import { REGIONS, type Region } from './muscles'
import {
  addLabel,
  chooseMuscle,
  guessMuscle,
  lastLine,
  musclesForQuery,
  panelHeading,
  panelSections,
  recentChips,
  searchResults,
  titleCase,
} from './picker-core'

const hist = (entries: Record<string, { reps: number; weightKg: number }> = {}): MuscleHistory => ({
  days: [],
  lastTop: new Map(Object.entries(entries)),
  firstDate: null,
})
const none = Object.fromEntries(REGIONS.map((r) => [r, null])) as Record<Region, number | null>
const sections = (regions: Region[], h = hist(), inW = new Set<string>(), custom = {}, since = none) =>
  panelSections(regions, h, since, inW, 'metric', custom)
const names = (s: ReturnType<typeof sections>[number], title: string | null) =>
  s.groups.find((g) => g.title === title)?.rows.map((r) => r.name) ?? []

describe('labels', () => {
  it('pluralises', () => {
    expect([panelHeading(1), panelHeading(2), addLabel(1), addLabel(2)]).toEqual([
      '1 Muscle', '2 Muscles', 'Add 1 Exercise', 'Add 2 Exercises',
    ])
  })
  it('formats the last line', () => {
    expect(lastLine({ reps: 8, weightKg: 60 }, 'metric')).toBe('Last: 60 kg × 8')
    expect(lastLine({ reps: 12, weightKg: 0 }, 'metric')).toBe('Last: Bodyweight × 12')
    expect(lastLine(undefined, 'metric')).toBe('')
  })
})

describe('panelSections', () => {
  it('writes the header from the calendar', () => {
    expect(sections(['calves'], hist(), new Set(), {}, { ...none, calves: 10 })[0].header).toBe('Calves · last trained 10 days ago')
    expect(sections(['calves'])[0].header).toBe('Calves · not trained yet')
  })
  it('puts lifts with history first, then table order, then Also trains this', () => {
    const s = sections(['quads'], hist({ 'leg extension': { reps: 8, weightKg: 60 } }))[0]
    const main = s.groups[0].rows
    expect(main[0]).toEqual({ name: 'Leg Extension', sub: 'Last: 60 kg × 8', inWorkout: false })
    expect(main[1].name).toBe('Squat')
    expect(s.groups[s.groups.length - 1].title).toBe('Also trains this')
    expect(names(s, 'Also trains this')).toContain('Deadlift')
  })
  it('lists each lift once across sections', () => {
    const all = sections(['chest', 'triceps', 'shoulders']).flatMap((s) => s.groups.flatMap((g) => g.rows.map((r) => r.name)))
    expect(new Set(all).size).toBe(all.length)
    expect(names(sections(['chest', 'triceps'])[1], null)).not.toContain('Chest Dip')
  })
  it('keeps a lift under the later region it mainly trains', () => {
    const [quads, hams] = sections(['quads', 'hamstrings'])
    expect(names(hams, null)).toContain('Deadlift')
    expect(quads.groups.flatMap((g) => g.rows.map((r) => r.name))).not.toContain('Deadlift')
  })
  it('splits shoulders by head', () => {
    const s = sections(['shoulders'])[0]
    expect(s.groups.slice(0, 3).map((g) => g.title)).toEqual(['Front', 'Side', 'Rear'])
    expect(names(s, 'Side')).toContain('Lateral Raise')
  })
  it('marks lifts already in the workout, ignoring case', () => {
    const r = sections(['calves'], hist(), new Set(['calf raise']))[0].groups[0].rows
    expect(r.find((x) => x.name === 'Calf Raise')?.inWorkout).toBe(true)
    expect(r.find((x) => x.name === 'Seated Calf Raise')?.inWorkout).toBe(false)
  })
  it('places custom lifts, with and without a head', () => {
    const custom = { 'cable y raise': { primary: ['shoulders'], secondary: [] } } as const
    const s = sections(['shoulders'], hist(), new Set(), custom)[0]
    expect(names(s, null)).toEqual(['Cable Y Raise'])
  })
})

describe('search words', () => {
  it('maps words to regions', () => {
    expect(musclesForQuery('legs')).toEqual(['quads', 'hamstrings', 'glutes', 'calves'])
    expect(musclesForQuery('le')).toEqual([])
    expect(musclesForQuery('lat')).toEqual(['lats'])
    expect(musclesForQuery('back')).toEqual(['upperBack', 'lats', 'lowerBack'])
    expect(sections(musclesForQuery('legs'))[0].groups[0].rows[0].name).toBe('Squat')
  })
})

describe('searchResults', () => {
  const search = (q: string, h = hist(), inW = new Set<string>()) => searchResults(q, [], h, none, inW, 'metric', {})
  it('shows each lift once for a muscle word, Squat first', () => {
    const r = search('legs')
    expect(r.sections.map((s) => s.region)).toEqual(['quads', 'hamstrings', 'glutes', 'calves'])
    expect(r.sections[0].groups[0].rows[0].name).toBe('Squat')
    const all = [...r.sections.flatMap((s) => s.groups.flatMap((g) => g.rows)), ...r.others].map((x) => x.name.toLowerCase())
    expect(new Set(all).size).toBe(all.length)
    expect(r.typed).toBe('legs')
  })
  it('lists name matches with their last set, and no Add row for a known lift', () => {
    const r = search('squat', hist({ squat: { reps: 5, weightKg: 100 } }), new Set(['front squat']))
    expect(r.sections).toEqual([])
    expect(r.others[0]).toEqual({ name: 'Squat', sub: 'Last: 100 kg × 5', inWorkout: false })
    expect(r.others.find((o) => o.name === 'Front Squat')?.inWorkout).toBe(true)
    expect(r.typed).toBeNull()
  })
  it('offers what was typed when nothing has that name', () => {
    expect(search('cable y raise').typed).toBe('cable y raise')
  })
})

describe('chooseMuscle', () => {
  it('keeps up to 2, the first is the main one', () => {
    expect(chooseMuscle([], 'shoulders')).toEqual(['shoulders'])
    expect(chooseMuscle(['shoulders'], 'traps')).toEqual(['shoulders', 'traps'])
  })
  it('a third tap replaces the second', () => {
    expect(chooseMuscle(['shoulders', 'traps'], 'lats')).toEqual(['shoulders', 'lats'])
  })
  it('a second tap removes it; the other becomes the main one', () => {
    expect(chooseMuscle(['shoulders', 'traps'], 'traps')).toEqual(['shoulders'])
    expect(chooseMuscle(['shoulders', 'traps'], 'shoulders')).toEqual(['traps'])
  })
})

describe('custom lift guess', () => {
  it('guesses by the longest keyword', () => {
    expect(guessMuscle('Cable Y Raise')).toBe('shoulders')
    expect(guessMuscle('Seated Leg Curl')).toBe('hamstrings')
    expect(guessMuscle('Zottman Curls')).toBe('biceps')
    expect(guessMuscle('Farmers Walk')).toBeNull()
  })
  it('title-cases', () => {
    expect(titleCase('cable y raise')).toBe('Cable Y Raise')
    expect(titleCase('RDL machine')).toBe('RDL Machine')
  })
})

describe('recentChips', () => {
  it('caps at 4 and marks added', () => {
    const c = recentChips(['A', 'B', 'C', 'D', 'E'], new Set(['b']))
    expect(c).toHaveLength(4)
    expect(c[1]).toEqual({ name: 'B', added: true })
  })
})
