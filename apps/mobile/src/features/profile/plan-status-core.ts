import { computeTrend, LB_PER_KG, trendSlopeLbPerWeek, type Goal, type WeightPoint } from '@nutai/goals'

export const PLAN_STATUS = {
  windowDays: 14,
  minWeighIns: 4,
  withinShareOfRate: 0.5,
  maintainToleranceKg: 0.1,
} as const

export interface PlanStatus {
  line: string
  caption: string
}

function fmt(lb: number, imperial: boolean): string {
  const v = Number((imperial ? lb : lb / LB_PER_KG).toFixed(2))
  return `${v > 0 ? '+' : ''}${v} ${imperial ? 'lb' : 'kg'} a week`
}

export function planStatus(i: {
  goal: Goal
  plannedRateLbPerWeek: number | null
  weights: readonly WeightPoint[]
  today: number
  guarded: boolean
  imperial: boolean
}): PlanStatus {
  const { windowDays, minWeighIns, withinShareOfRate, maintainToleranceKg } = PLAN_STATUS
  const recent = i.weights.filter((w) => w.day > i.today - windowDays)
  if (recent.length < minWeighIns) {
    const n = recent.length
    return {
      line: 'Not enough weigh-ins yet',
      caption: `${n} weigh-in${n === 1 ? '' : 's'} in ${windowDays} days, need ${minWeighIns}`,
    }
  }
  const slope = trendSlopeLbPerWeek(computeTrend(i.weights), windowDays)
  if (slope === null) {
    return { line: 'Not enough weigh-ins yet', caption: `0 weigh-ins in ${windowDays} days, need ${minWeighIns}` }
  }
  const trend = `${windowDays / 7}-week trend ${fmt(slope, i.imperial)}`
  if (i.guarded) return { line: 'Your weight trend', caption: trend }

  const rate = i.plannedRateLbPerWeek
  if (rate === null && i.goal !== 'maintain') return { line: 'No pace set', caption: trend }

  const planned = i.goal === 'gain' ? (rate ?? 0) : i.goal === 'lose' ? -(rate ?? 0) : 0
  const caption = `${trend} · plan ${fmt(planned, i.imperial)}`
  const gap = slope - planned

  if (i.goal === 'maintain') {
    const tol = maintainToleranceKg * LB_PER_KG
    const line = gap > tol ? 'Drifting up' : gap < -tol ? 'Drifting down' : 'Holding steady'
    return { line, caption }
  }
  const verb = i.goal === 'gain' ? 'Gaining' : 'Losing'
  // Positive when moving further in the goal's direction than planned.
  const along = i.goal === 'gain' ? gap : -gap
  const tol = Math.abs(planned) * withinShareOfRate
  const how = along > tol ? 'faster than planned' : along < -tol ? 'slower than planned' : 'as planned'
  return { line: `${verb} ${how}`, caption }
}
