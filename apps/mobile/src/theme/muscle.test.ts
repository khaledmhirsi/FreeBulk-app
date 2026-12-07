import { describe, expect, it } from 'vitest'
import type { Step } from '../features/workouts/muscle-map-core'
import { contrastRatio } from './area'
import { dimmedFill, mixHex, stepFill, stepLip } from './muscle'
import { brandDark, brandLight, palette } from './tokens'

const STEPS: readonly Step[] = [0, 1, 2, 3, 4, 5]
const RAMP_STEPS: readonly Step[] = [1, 2, 3, 4, 5]
const lum = (hex: string) => contrastRatio(hex, palette.black)

describe.each([['light', brandLight], ['dark', brandDark]] as const)('muscle colours, %s', (name, brand) => {
  const { ramp } = brand.muscle
  it('lightness runs one way', () => {
    for (let i = 1; i < 5; i++) {
      if (name === 'light') expect(lum(ramp[i]!)).toBeLessThan(lum(ramp[i - 1]!))
      else expect(lum(ramp[i]!)).toBeGreaterThan(lum(ramp[i - 1]!))
    }
  })
  it('neighbouring steps and R1 vs unfilled are at least 1.2:1', () => {
    for (let s = 1; s <= 5; s++) {
      expect(contrastRatio(stepFill(brand, s as Step), stepFill(brand, (s - 1) as Step)), `step ${s}`).toBeGreaterThanOrEqual(1.2)
    }
  })
  it('lips are 88 percent of the step over black', () => {
    ramp.forEach((c, i) => expect(brand.muscle.rampLip[i]).toBe(mixHex(c, palette.black, 0.88)))
    expect(stepLip(brand, 0)).toBe(brand.muscle.unfilledLip)
    expect(stepLip(brand, 3)).toBe(brand.muscle.rampLip[2])
  })
  it('a selected R5 and every isolated step stand out from every dimmed step', () => {
    for (const d of STEPS) {
      expect(contrastRatio(stepFill(brand, 5), dimmedFill(brand, d)), `R5 vs dim ${d}`).toBeGreaterThanOrEqual(1.15)
      for (const s of RAMP_STEPS) {
        expect(contrastRatio(stepFill(brand, s), dimmedFill(brand, d)), `${s} vs dim ${d}`).toBeGreaterThanOrEqual(1.15)
      }
    }
  })
  it('white on chunky is 4.5:1, link is readable, and no ramp colour is safety red', () => {
    expect(contrastRatio(palette.white, brand.chunky)).toBeGreaterThanOrEqual(4.5)
    expect(contrastRatio(brand.link, brand.card)).toBeGreaterThanOrEqual(4.5)
    for (const c of [...ramp, ...brand.muscle.rampLip, brand.muscle.blinkPeak]) expect(c).not.toBe(brand.safety)
  })
  it('stepFill(0) is unfilled', () => {
    expect(stepFill(brand, 0)).toBe(brand.muscle.unfilled)
  })
})

describe('mixHex', () => {
  it('mixes t of a over b, rounded per channel', () => {
    expect(mixHex(palette.white, palette.black, 0.5)).toBe(`#${'80'.repeat(3)}`)
    expect(mixHex(palette.white, palette.black, 1)).toBe(palette.white)
  })
})
