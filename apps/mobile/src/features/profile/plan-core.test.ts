import { describe, expect, it } from 'vitest'
import { targetsEdited, targetsMoved } from './plan-core'

const goal = { targetKcal: 2600.4, protein_g: 180.2, fat_g: 70.4 }

describe('targetsMoved', () => {
  it('is true on the first load, when there is nothing in the fields yet', () => {
    expect(targetsMoved(null, goal)).toBe(true)
  })

  it('is false when only the adaptive switch wrote a new row (same numbers)', () => {
    expect(targetsMoved(goal, { ...goal })).toBe(false)
  })

  it('ignores differences the fields cannot show (they hold whole numbers)', () => {
    expect(targetsMoved(goal, { targetKcal: 2600.2, protein_g: 180.4, fat_g: 70.1 })).toBe(false)
  })

  it('is true when a new phase or the weekly adapt moved any target', () => {
    expect(targetsMoved(goal, { ...goal, targetKcal: 2400 })).toBe(true)
    expect(targetsMoved(goal, { ...goal, protein_g: 170 })).toBe(true)
    expect(targetsMoved(goal, { ...goal, fat_g: 80 })).toBe(true)
  })
})

describe('targetsEdited', () => {
  it('is false while the typed numbers match the saved ones: Save stays off', () => {
    expect(targetsEdited(goal, { kcal: 2600, protein: 180, fat: 70 })).toBe(false)
  })

  it('is false with no goal loaded', () => {
    expect(targetsEdited(null, { kcal: 2600, protein: 180, fat: 70 })).toBe(false)
  })

  it('is true once any one target was changed', () => {
    expect(targetsEdited(goal, { kcal: 2500, protein: 180, fat: 70 })).toBe(true)
    expect(targetsEdited(goal, { kcal: 2600, protein: 190, fat: 70 })).toBe(true)
    expect(targetsEdited(goal, { kcal: 2600, protein: 180, fat: 60 })).toBe(true)
  })
})
