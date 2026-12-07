import { describe, expect, it } from 'vitest'
import { kcalReached, kcalRemaining, proteinLeft, proteinReached } from './index'

describe('proteinReached / proteinLeft', () => {
  it.each([
    [146, 150, 4, false],
    [149.6, 150, 0, true],
    [149.4, 150, 1, false],
    [150, 150, 0, true],
    [151, 150, 0, true],
  ])('%s of %s g: %s g left, reached %s', (eaten, target, left, reached) => {
    expect(proteinLeft(eaten, target)).toBe(left)
    expect(proteinReached(eaten, target)).toBe(reached)
  })

  it('is never reached without a target', () => {
    expect(proteinReached(20, 0)).toBe(false)
    expect(proteinReached(0, 0.3)).toBe(false)
  })
})

describe('kcalRemaining', () => {
  it('is whole target minus whole eaten, negative when over', () => {
    expect(kcalRemaining(2999.6, 3000)).toBe(0)
    expect(kcalRemaining(2950.2, 3000)).toBe(50)
    expect(kcalRemaining(3120.4, 3000)).toBe(-120)
  })
})

describe('kcalReached', () => {
  it('needs nothing left on the shown digits', () => {
    expect(kcalReached(2999.6, 3000)).toBe(true)
    expect(kcalReached(2950, 3000)).toBe(false)
    expect(kcalReached(10, 0)).toBe(false)
  })
})
