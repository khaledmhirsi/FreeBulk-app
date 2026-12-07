import { describe, expect, it } from 'vitest'
import { androidTodayView } from './android-core'
import { buildSnapshot, type SnapshotInput } from './snapshot-core'

const now = new Date(2026, 10, 27, 12).getTime()
const input = (over: Partial<SnapshotInput> = {}): SnapshotInput => ({
  date: '2026-11-27',
  goal: { goalType: 'gain', protein_g: 160, carbs_g: 300, fat_g: 80 },
  budget: { targetKcal: 2800, rolloverKcal: 0, burnedAddedKcal: 0 },
  totals: { kcal: 1400, protein_g: 92, carbs_g: 150, fat_g: 40, mealCount: 2, pendingCount: 0 },
  health: null,
  streak: { days: 3 },
  prefs: { streakEnabled: true, todayEmphasis: 'protein' },
  usualSlots: [],
  loggedSlotsToday: ['breakfast'],
  ...over,
})

describe('androidTodayView', () => {
  it('leads with protein, then calories, the macro line and the coach line', () => {
    const v = androidTodayView(buildSnapshot(input(), now))
    expect(v).toMatchObject({
      kind: 'today',
      first: { tone: 'protein', block: { value: '68', caption: 'g protein to go' } },
      second: { tone: 'nutrition', block: { value: '1,400', caption: 'kcal to go' } },
      macros: 'Carbs 150/300 g · Fat 40/80 g',
      pending: null,
      next: '68 g protein to go, 2 meals left today',
    })
  })

  it('leads with calories when that is the saved emphasis, and counts pending scans', () => {
    const s = buildSnapshot(input({ prefs: { streakEnabled: true, todayEmphasis: 'calories' }, totals: { ...input().totals, pendingCount: 2 } }), now)
    const v = androidTodayView(s)
    expect(v.kind === 'today' && [v.first.tone, v.second.tone, v.pending]).toEqual(['nutrition', 'protein', '+2 pending'])
  })

  it('shows the setup sentence before onboarding, never zeros', () => {
    expect(androidTodayView(buildSnapshot(input({ goal: null, budget: null }), now))).toEqual({
      kind: 'message',
      text: 'Set up FreeBulk to see your protein target',
    })
  })

  it('claims nothing about targets when the snapshot could not be read', () => {
    expect(androidTodayView(null)).toEqual({ kind: 'message', text: 'Open FreeBulk to see today' })
  })
})
