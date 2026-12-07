import { LB_PER_KG, type Goal, type WeightPoint } from '@nutai/goals'
import { describe, expect, it } from 'vitest'
import { planStatus } from './plan-status-core'

const today = 20_000
const kgRate = (kg: number) => kg * LB_PER_KG

function ramp(kgPerWeek: number, days = 60): WeightPoint[] {
  return Array.from({ length: days }, (_, i) => {
    const day = today - (days - 1) + i
    return { day, weightKg: 80 + (kgPerWeek / 7) * (day - (today - (days - 1))) }
  })
}

function status(goal: Goal, plannedKg: number | null, weights: WeightPoint[], extra = {}) {
  return planStatus({
    goal,
    plannedRateLbPerWeek: plannedKg === null ? null : kgRate(plannedKg),
    weights,
    today,
    guarded: false,
    imperial: false,
    ...extra,
  })
}

describe('planStatus', () => {
  it('gain as planned, with both numbers', () => {
    expect(status('gain', 0.25, ramp(0.3))).toEqual({
      line: 'Gaining as planned',
      caption: '2-week trend +0.3 kg a week · plan +0.25 kg a week',
    })
  })

  it('gain slower and faster', () => {
    expect(status('gain', 0.25, ramp(0.1)).line).toBe('Gaining slower than planned')
    expect(status('gain', 0.25, ramp(0.6)).line).toBe('Gaining faster than planned')
  })

  it('lose as planned, faster, slower', () => {
    expect(status('lose', 0.5, ramp(-0.5)).line).toBe('Losing as planned')
    expect(status('lose', 0.5, ramp(-0.9)).line).toBe('Losing faster than planned')
    expect(status('lose', 0.5, ramp(-0.1)).line).toBe('Losing slower than planned')
  })

  it('maintain holds, drifts up, drifts down', () => {
    expect(status('maintain', 0, ramp(0))).toEqual({
      line: 'Holding steady',
      caption: '2-week trend 0 kg a week · plan 0 kg a week',
    })
    expect(status('maintain', 0, ramp(0.3)).line).toBe('Drifting up')
    expect(status('maintain', 0, ramp(-0.3)).line).toBe('Drifting down')
    expect(status('maintain', null, ramp(0)).line).toBe('Holding steady')
  })

  it('imperial captions', () => {
    expect(status('gain', 0.25, ramp(0.3), { imperial: true }).caption).toBe(
      '2-week trend +0.66 lb a week · plan +0.55 lb a week',
    )
  })

  it('not enough weigh-ins in the window', () => {
    const old = ramp(0.3).filter((w) => w.day <= today - 14)
    const recent = (n: number) => ramp(0.3).filter((w) => w.day > today - 14).slice(0, n)
    expect(status('gain', 0.25, [...old, ...recent(3)])).toEqual({
      line: 'Not enough weigh-ins yet',
      caption: '3 weigh-ins in 14 days, need 4',
    })
    expect(status('gain', 0.25, [...old, ...recent(1)]).caption).toBe('1 weigh-in in 14 days, need 4')
    expect(status('gain', 0.25, []).caption).toBe('0 weigh-ins in 14 days, need 4')
  })

  it('guarded shows the trend only', () => {
    expect(status('gain', 0.25, ramp(0.3), { guarded: true })).toEqual({
      line: 'Your weight trend',
      caption: '2-week trend +0.3 kg a week',
    })
  })

  it('no pace set', () => {
    expect(status('gain', null, ramp(0.3))).toEqual({
      line: 'No pace set',
      caption: '2-week trend +0.3 kg a week',
    })
  })
})
