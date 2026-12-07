import type { TodayState } from '../../data/today'
import { budgetNote, heroMeters, type HeroMeter } from '../home/hero-core'

/** Food's day summary: the same meters as Home's hero, from the same core, so the two never disagree. */
export interface FoodSummary {
  /** Null with no plan yet. */
  meters: { lead: HeroMeter; second: HeroMeter } | null
  note: string | null
  /** Scans still analysing: counted as zero, shown in violet. */
  pending: number
}

export function foodSummary(s: Pick<TodayState, 'goal' | 'budget' | 'totals' | 'prefs' | 'isToday'>): FoodSummary {
  const { goal, budget, totals } = s
  if (!goal || !budget) return { meters: null, note: null, pending: totals.pendingCount }
  return {
    meters: heroMeters({
      goalType: goal.goalType,
      emphasis: s.prefs.todayEmphasis,
      isToday: s.isToday,
      kcal: totals.kcal,
      targetKcal: budget.targetKcal,
      protein_g: totals.protein_g,
      proteinTarget_g: goal.protein_g,
    }),
    note: budgetNote(budget),
    pending: totals.pendingCount,
  }
}
