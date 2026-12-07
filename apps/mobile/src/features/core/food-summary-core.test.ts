import { describe, expect, it } from 'vitest'
import { DEFAULT_PREFERENCES } from '../../data/preferences-core'
import type { DayTotals } from '../../data/today-core'
import type { CurrentGoal } from '../../data/repo'
import { budgetNote, heroMeters } from '../home/hero-core'
import { foodSummary } from './food-summary-core'

const goal = { goalType: 'gain', targetKcal: 2850, protein_g: 165, fat_g: 80, carbs_g: 350 } as CurrentGoal
const budget = { baseKcal: 2850, rolloverKcal: 200, burnedKcal: 0, burnedAddedKcal: 0, targetKcal: 3050 }
const totals = { kcal: 1635, protein_g: 136, fat_g: 50, carbs_g: 180, pendingCount: 0 } as DayTotals
const day = { goal, budget, totals, prefs: DEFAULT_PREFERENCES, isToday: true }

describe('foodSummary', () => {
  it('has no meters and no note before there is a plan', () => {
    expect(foodSummary({ ...day, goal: null, budget: null })).toMatchObject({ meters: null, note: null })
  })

  it('leads with the meter the Main Number setting asks for', () => {
    expect(foodSummary({ ...day, prefs: { ...DEFAULT_PREFERENCES, todayEmphasis: 'calories' } }).meters?.lead.key).toBe('calories')
    expect(foodSummary({ ...day, prefs: { ...DEFAULT_PREFERENCES, todayEmphasis: 'protein' } }).meters?.lead.key).toBe('protein')
  })

  it('shows exactly the meters Home shows for the same day', () => {
    for (const isToday of [true, false]) {
      expect(foodSummary({ ...day, isToday }).meters).toEqual(
        heroMeters({
          goalType: goal.goalType,
          emphasis: DEFAULT_PREFERENCES.todayEmphasis,
          isToday,
          kcal: totals.kcal,
          targetKcal: budget.targetKcal,
          protein_g: totals.protein_g,
          proteinTarget_g: goal.protein_g,
        }),
      )
    }
  })

  it('counts scans still analysing and explains the budget', () => {
    const s = foodSummary({ ...day, totals: { ...totals, pendingCount: 2 } })
    expect(s.pending).toBe(2)
    expect(s.note).toBe(budgetNote(budget))
  })
})
