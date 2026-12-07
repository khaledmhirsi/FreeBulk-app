import { describe, expect, it } from 'vitest'
import {
  PROTEIN_PRESETS,
  computeMacros,
  classifyPace,
  matchingProteinPreset,
  perMealProteinG,
  proteinTargetG,
  recommendedRateBand,
} from './index.js'

describe('protein targets', () => {
  it('scales with body weight, in whole grams', () => {
    expect(proteinTargetG(80, 1.6)).toBe(128)
    expect(proteinTargetG(80, 2.2)).toBe(176)
    expect(proteinTargetG(72.5, 1.9)).toBe(138)
  })

  it('offers 1.6, 1.9 and 2.2 g/kg, each with an explanation', () => {
    expect(PROTEIN_PRESETS.map((p) => p.gPerKg)).toEqual([1.6, 1.9, 2.2])
    for (const p of PROTEIN_PRESETS) expect(p.explanation.length).toBeGreaterThan(20)
  })

  it('recognises a stored target as a preset, and a custom one as none', () => {
    expect(matchingProteinPreset(80, 152)).toBe(1.9)
    expect(matchingProteinPreset(80, 160)).toBeNull()
  })

  it('reads an untouched plan as a preset, never as Custom', () => {
    for (const goal of ['gain', 'maintain', 'lose'] as const) {
      for (const kg of [48.3, 61, 72.5, 80, 97.7, 131]) {
        expect(matchingProteinPreset(kg, computeMacros(2600, kg, goal).protein_g), `${goal} at ${kg} kg`).not.toBeNull()
      }
    }
  })

  it('splits the day evenly across meals, four by default', () => {
    expect(perMealProteinG(160)).toBe(40)
    expect(perMealProteinG(160, 5)).toBe(32)
    expect(perMealProteinG(160, 0)).toBe(160)
  })
})

describe('recommendedRateBand', () => {
  it('gains 0.25 to 0.5 %/week, slower for advanced lifters', () => {
    expect(recommendedRateBand('gain', 'beginner')).toEqual({ lowPct: 0.25, highPct: 0.5 })
    expect(recommendedRateBand('gain')).toEqual({ lowPct: 0.25, highPct: 0.5 })
    expect(recommendedRateBand('gain', 'advanced')).toEqual({ lowPct: 0, highPct: 0.25 })
  })

  it('loses 0.5 to 1 %/week whatever the experience', () => {
    expect(recommendedRateBand('lose', 'advanced')).toEqual({ lowPct: -1, highPct: -0.5 })
  })
})

describe('classifyPace', () => {
  const at = (goal: 'gain' | 'lose' | 'maintain', slopeKgPerWeek: number | null) =>
    classifyPace({ goal, weightKg: 80, slopeKgPerWeek })

  it('reads a gain against the band', () => {
    expect(at('gain', 0.3).status).toBe('on_pace') // 0.375 %
    expect(at('gain', 0.1).status).toBe('slower')
    expect(at('gain', 0.6).status).toBe('faster')
    expect(at('gain', 0.3).pctPerWeek).toBeCloseTo(0.375)
  })

  it('reads a cut in its own direction: losing more than 1 % is faster', () => {
    expect(at('lose', -0.6).status).toBe('on_pace') // -0.75 %
    expect(at('lose', -1.0).status).toBe('faster')
    expect(at('lose', -0.2).status).toBe('slower')
  })

  it('says so when the trend moves against the plan', () => {
    expect(at('gain', -0.2)).toMatchObject({ status: 'slower' })
    expect(at('gain', -0.2).sentence).toMatch(/moving down/)
    expect(at('lose', 0.2).sentence).toMatch(/moved up/)
  })

  it('never suggests eating less on a cut', () => {
    for (const slope of [-0.2, 0, 0.2]) expect(at('lose', slope).sentence).not.toMatch(/deficit|lower target|eat(ing)? less/i)
  })

  it('holds steady on maintain inside a quarter percent', () => {
    expect(at('maintain', 0.1).status).toBe('on_pace')
    expect(at('maintain', 0.4).status).toBe('faster')
    expect(at('maintain', -0.4).status).toBe('slower')
  })

  it('claims nothing without a slope', () => {
    expect(at('gain', null)).toMatchObject({ status: 'unknown', pctPerWeek: null })
  })

  it('never uses judgement words', () => {
    for (const goal of ['gain', 'lose', 'maintain'] as const) {
      for (const slope of [-1.2, -0.6, -0.2, 0, 0.1, 0.3, 0.6, null]) {
        expect(at(goal, slope).sentence).not.toMatch(/fail|bad|behind|missed|should|too (fast|slow)/i)
      }
    }
  })
})
