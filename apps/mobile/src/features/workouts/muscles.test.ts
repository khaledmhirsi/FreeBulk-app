import { describe, expect, it } from 'vitest'
import { EXERCISES } from './exercises'
import { LIFT_MUSCLES, musclesOf, REGIONS } from './muscles'

const entries = Object.entries(LIFT_MUSCLES)

describe('LIFT_MUSCLES', () => {
  it('covers every built-in lift and nothing else', () => {
    const names = EXERCISES.map((e) => e.name)
    expect(names).toHaveLength(59)
    expect(entries).toHaveLength(59)
    for (const n of names) expect(LIFT_MUSCLES[n], n).toBeDefined()
    for (const [k] of entries) expect(names, k).toContain(k)
  })

  it('keeps each entry inside the caps', () => {
    for (const [name, m] of entries) {
      expect(m.primary.length, name).toBeGreaterThanOrEqual(1)
      expect(m.primary.length, name).toBeLessThanOrEqual(2)
      expect(m.secondary.length, name).toBeLessThanOrEqual(3)
      for (const p of m.primary) expect(m.secondary, name).not.toContain(p)
      expect(m.primary as readonly string[], name).not.toContain('adductors')
    }
  })

  it('gives every region at least 2 primary lifts', () => {
    for (const r of REGIONS) {
      expect(entries.filter(([, m]) => m.primary.includes(r)).length, r).toBeGreaterThanOrEqual(2)
    }
  })

  it('sets head exactly when shoulders is involved', () => {
    for (const [name, m] of entries) {
      const involved = m.primary.includes('shoulders') || m.secondary.includes('shoulders')
      expect(m.head !== undefined, name).toBe(involved)
    }
  })

  it('matches the muscle table on spot checks', () => {
    expect(LIFT_MUSCLES['Deadlift']).toEqual({ primary: ['glutes', 'hamstrings'], secondary: ['lowerBack', 'quads', 'traps'] })
    expect(LIFT_MUSCLES['Chest Dip']?.primary).toEqual(['chest', 'triceps'])
    expect(LIFT_MUSCLES['Close Grip Bench Press']).toEqual({ primary: ['triceps'], secondary: ['chest', 'shoulders'], head: 'Front' })
    expect(LIFT_MUSCLES['Face Pull']).toMatchObject({ primary: ['shoulders', 'upperBack'], head: 'Rear' })
    expect(LIFT_MUSCLES['Good Morning']).toEqual({ primary: ['hamstrings', 'lowerBack'], secondary: ['glutes'] })
    expect(LIFT_MUSCLES['Cable Lateral Raise']).toEqual({ primary: ['shoulders'], secondary: ['traps'], head: 'Side' })
    expect(LIFT_MUSCLES['Wrist Curl']?.primary).toEqual(['forearms'])
    expect(LIFT_MUSCLES['Seated Calf Raise']?.primary).toEqual(['calves'])
    expect(LIFT_MUSCLES['Squat']?.secondary).toEqual(['adductors', 'hamstrings', 'lowerBack'])
  })
})

describe('musclesOf', () => {
  it('finds built-ins case-insensitively', () => {
    expect(musclesOf('bench press', {})).toBe(LIFT_MUSCLES['Bench Press'])
    expect(musclesOf('BENCH PRESS', {})).toBe(LIFT_MUSCLES['Bench Press'])
  })

  it('falls back to custom, else null, and never overrides a built-in', () => {
    const custom = { 'cable y raise': { primary: ['shoulders'], secondary: [] } } as const
    expect(musclesOf('Cable Y Raise', {})).toBeNull()
    expect(musclesOf('Cable Y Raise', custom)).toEqual(custom['cable y raise'])
    const hijack = { 'bench press': { primary: ['calves'], secondary: [] } } as const
    expect(musclesOf('Bench Press', hijack)).toBe(LIFT_MUSCLES['Bench Press'])
  })
})
