import { describe, expect, it } from 'vitest'
import { localDate } from '../data/date-utils'
import { buildSnapshot, buildTimeline, kcalBlock, nextLine, proteinBlock, type SnapshotInput } from './snapshot-core'

const at = (hour: number, minute = 0) => new Date(2026, 10, 27, hour, minute).getTime()

function input(over: {
  goalType?: 'lose' | 'maintain' | 'gain'
  eaten?: { kcal?: number; protein_g?: number }
  emphasis?: string
  targetKcal?: number
} = {}): SnapshotInput {
  return {
    date: '2026-11-27',
    goal: { goalType: over.goalType ?? 'gain', protein_g: 160, carbs_g: 300, fat_g: 80 },
    budget: { targetKcal: over.targetKcal ?? 2800, rolloverKcal: 0, burnedAddedKcal: 0 },
    totals: { kcal: over.eaten?.kcal ?? 1400, protein_g: over.eaten?.protein_g ?? 92, carbs_g: 150, fat_g: 40, mealCount: 2, pendingCount: 0 },
    health: null,
    streak: { days: 3 },
    prefs: { streakEnabled: true, todayEmphasis: over.emphasis ?? 'protein' },
    usualSlots: [],
    loggedSlotsToday: ['breakfast'],
  }
}

describe('protein-first fields', () => {
  it('leads with protein to go and carries calories as the second block', () => {
    const s = buildSnapshot(input(), at(12))
    expect(s.hero).toBe('protein')
    expect(s.proteinBlock).toEqual({ value: '68', caption: 'g protein to go', line: '68 g protein to go', fraction: 92 / 160, reached: false })
    expect(s.kcalBlock).toMatchObject({ value: '1,400', caption: 'kcal to go', line: '1,400 kcal to go', fraction: 0.5 })
    expect(s.next).toBe('68 g protein to go, 2 meals left today')
  })

  it('leads with calories only when that is the saved Today emphasis', () => {
    expect(buildSnapshot(input({ emphasis: 'calories' }), at(12)).hero).toBe('calories')
    for (const emphasis of ['protein', 'streak', 'neutral']) expect(buildSnapshot(input({ emphasis }), at(12)).hero).toBe('protein')
  })

  it('shows a reached protein target as what was eaten, with a full bar', () => {
    expect(proteinBlock(171.6, 160)).toEqual({ value: '172', caption: 'g protein eaten', line: 'Protein target reached', fraction: 1, reached: true })
  })

  it('is reached on the whole grams Home shows: 159.6 of 160 reads "160 of 160", 159.4 is 1 g to go', () => {
    expect(proteinBlock(159.6, 160)).toMatchObject({ line: 'Protein target reached', reached: true })
    expect(proteinBlock(159.4, 160)).toMatchObject({ value: '1', line: '1 g protein to go', reached: false })
    expect(proteinBlock(159.4, 160).fraction).toBeLessThan(1)
    expect(proteinBlock(160, 160).reached).toBe(true)
  })

  it('measures against the budget target it is given, which is the training-adjusted one', () => {
    const s = buildSnapshot(input({ targetKcal: 3000 }), at(12))
    expect(s.kcalTarget).toBe(3000)
    expect(s.kcalRemaining).toBe(1600)
    expect(s.kcalBlock?.line).toBe('1,600 kcal to go')
  })

  it('has no blocks and no line before a goal exists', () => {
    const s = buildSnapshot({ ...input(), goal: null, budget: null }, at(12))
    expect(s).toMatchObject({ proteinBlock: null, kcalBlock: null, proteinNewDay: null, next: '', kcalTarget: null })
  })
})

describe('goal-aware calorie wording', () => {
  it('counts a gain goal up, and reaching it is the success state', () => {
    expect(kcalBlock('gain', 2000, 2800)).toMatchObject({ value: '800', caption: 'kcal to go', reached: false })
    expect(kcalBlock('gain', 3100, 2800)).toEqual({ value: '3,100', caption: 'kcal eaten', line: 'Calorie target reached', fraction: 1, reached: true })
  })

  it('says "left" on a cut, and states an over day as a plain fact that is not a success', () => {
    expect(kcalBlock('lose', 1500, 2000)).toMatchObject({ value: '500', caption: 'kcal left', line: '500 kcal left', reached: false })
    expect(kcalBlock('lose', 2180, 2000)).toMatchObject({ value: '180', caption: 'kcal over today', fraction: 1, reached: false })
    expect(kcalBlock('maintain', 2180, 2000).line).toBe('180 kcal over today')
  })

  it('never scolds, whatever the day looks like', () => {
    for (const goalType of ['gain', 'lose', 'maintain'] as const) {
      for (const kcal of [0, 1900, 2800, 3600]) {
        for (const protein_g of [0, 100, 200]) {
          const s = buildSnapshot(input({ goalType, eaten: { kcal, protein_g } }), at(19))
          const words = [s.proteinBlock!.caption, s.proteinBlock!.line, s.kcalBlock!.caption, s.kcalBlock!.line, s.next].join(' ')
          expect(words).not.toMatch(/budget|exceed|missed|too much|fail|warning/i)
          if (goalType === 'gain') expect(words).not.toMatch(/\bover\b/i)
        }
      }
    }
  })
})

describe('next line', () => {
  const base = { hour: 12, usualSlots: [], loggedSlotsToday: ['breakfast'], target: { kcal: 2000, protein_g: 160, carbs_g: 200, fat_g: 60 } }
  const remaining = (kcal: number, protein_g: number) => ({ kcal, protein_g, carbs_g: 0, fat_g: 0 })

  it('is a calm done state when the coach says the day is on target', () => {
    expect(nextLine({ ...base, goalType: 'gain', remaining: remaining(0, 0) })).toBe('On target for today. Nice work.')
    // A few grams or kcal still to go is not on target: Home still shows them.
    expect(nextLine({ ...base, goalType: 'gain', remaining: remaining(40, 2) })).toBe('2 g protein to go, 2 meals left today')
    // On a cut, calories left over are not a gap to close, unless most of the day is still uneaten.
    expect(nextLine({ ...base, goalType: 'lose', remaining: remaining(600, 0) })).toBe('On target for today. Nice work.')
    expect(nextLine({ ...base, goalType: 'lose', remaining: remaining(1200, 0) })).toBe('Protein done, 1,200 kcal left')
  })

  it('counts the meals the coach counts', () => {
    expect(nextLine({ ...base, goalType: 'gain', remaining: remaining(900, 90), hour: 8, loggedSlotsToday: [] })).toBe(
      '90 g protein to go, 3 meals left today',
    )
    expect(nextLine({ ...base, goalType: 'gain', remaining: remaining(900, 90), hour: 22 })).toBe('90 g protein to go, one meal left today')
  })

  it('gives no per-meal figure smaller than a real serving', () => {
    expect(nextLine({ ...base, goalType: 'maintain', remaining: remaining(500, 12) })).toBe('12 g protein to go, 2 meals left today')
  })

  it('moves on to calories once protein is done, in the goal\'s own words', () => {
    expect(nextLine({ ...base, goalType: 'gain', remaining: remaining(450, -4) })).toBe('Protein done, 450 kcal to go')
    expect(nextLine({ ...base, goalType: 'maintain', remaining: remaining(450, 0) })).toBe('Protein done, 450 kcal left')
  })

  it('keeps protein open once calories are covered, in words that fit every goal', () => {
    for (const goalType of ['lose', 'maintain', 'gain'] as const) {
      expect(nextLine({ ...base, goalType, remaining: remaining(-120, 40) })).toBe('Calories are covered. 40 g protein to go.')
    }
  })

  it('calls protein done exactly when the hero does', () => {
    // 159.6 of 160: the hero reads "160 of 160, Target reached".
    expect(nextLine({ ...base, goalType: 'gain', remaining: remaining(450, 0.4) })).toBe('Protein done, 450 kcal to go')
    expect(nextLine({ ...base, goalType: 'gain', remaining: remaining(450, 0.6) })).toBe('1 g protein to go, 2 meals left today')
  })
})

describe('timeline and day change', () => {
  it('re-renders at each later meal-slot boundary with the meals left then', () => {
    const entries = buildTimeline(input(), at(9, 30))
    expect(entries.map((e) => [e.date.getHours(), e.date.getMinutes()])).toEqual([[9, 30], [11, 0], [16, 0], [21, 0], [0, 0]])
    expect(entries.slice(0, 4).map((e) => e.snapshot.next)).toEqual([
      // Before 11:00 the coach counts at least three meals left; then lunch and dinner remain until lunch time passes.
      '68 g protein to go, 3 meals left today',
      '68 g protein to go, 2 meals left today',
      '68 g protein to go, one meal left today',
      '68 g protein to go, one meal left today',
    ])
  })

  it('adds no boundary that has already passed', () => {
    expect(buildTimeline(input(), at(21, 40)).map((e) => e.date.getHours())).toEqual([21, 0])
  })

  it('ends just past local midnight with a snapshot that is by then yesterday\'s', () => {
    const entries = buildTimeline(input(), at(18))
    const last = entries[entries.length - 1]!
    expect(last.date).toEqual(new Date(2026, 10, 28, 0, 0, 5))
    // Every earlier entry is still on the snapshot's day; only the last has left it, which is what flips the layout.
    expect(entries.slice(0, -1).every((e) => localDate(e.date.getTime()) === e.snapshot.date)).toBe(true)
    expect(localDate(last.date.getTime())).not.toBe(last.snapshot.date)
  })

  it('gives the new day the full protein target and none of yesterday\'s progress', () => {
    const s = buildSnapshot(input({ eaten: { kcal: 2900, protein_g: 171 } }), at(23))
    expect(s.proteinBlock?.reached).toBe(true)
    expect(s.proteinNewDay).toEqual({ value: '160', caption: 'g protein to go', line: '160 g protein to go', fraction: 0, reached: false })
  })
})
