import { describe, expect, it } from 'vitest'
import { SEEDED_BASELINES, accuracyDisclosure } from './index.js'

describe('accuracyDisclosure', () => {
  it('never calls a seeded number measured', () => {
    const d = accuracyDisclosure(SEEDED_BASELINES)
    expect(d.fullyMeasured).toBe(false)
    expect([...d.byPortionMethod, ...d.byFoodType].every((r) => !r.measured)).toBe(true)
  })

  it('covers every pathway and category with a source', () => {
    const d = accuracyDisclosure(SEEDED_BASELINES)
    expect(d.byPortionMethod).toHaveLength(Object.keys(SEEDED_BASELINES.pathwayHalfPct).length)
    expect(d.byFoodType).toHaveLength(Object.keys(SEEDED_BASELINES.categoryHalfPct).length)
    for (const r of [...d.byPortionMethod, ...d.byFoodType]) expect(r.source.length).toBeGreaterThan(10)
  })

  it('flips per row once the harness measures it', () => {
    const d = accuracyDisclosure({
      ...SEEDED_BASELINES,
      provenance: { all: 'seeded', 'category.liquid': 'measured' },
    })
    expect(d.byFoodType.find((r) => r.key === 'liquid')!.measured).toBe(true)
    expect(d.fullyMeasured).toBe(false)
  })
})
