import { describe, expect, it } from 'vitest'
import { AREAS, areaColor, areaSoft, onArea } from './area'
import { brandDark, brandLight, palette } from './tokens'

const KEY = { protein: 'protein', food: 'nutrition', water: 'sodium', sleep: 'indigo', training: 'activity', body: 'body' } as const

const lum = (hex: string) => {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const v = parseInt(hex.slice(i, i + 2), 16) / 255
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}
const contrast = (a: string, b: string) => {
  const [x, y] = [lum(a), lum(b)]
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05)
}

describe.each([['light', brandLight], ['dark', brandDark]] as const)('area colours, %s', (_n, brand) => {
  it('maps each area to its brand key', () => {
    for (const a of AREAS) expect(areaColor(brand, a)).toBe(brand[KEY[a]])
  })
  it('soft differs from card and from its own colour, and nothing is the safety red', () => {
    for (const a of AREAS) {
      expect(areaSoft(brand, a)).not.toBe(brand.card)
      expect(areaSoft(brand, a)).not.toBe(areaColor(brand, a))
      expect(areaColor(brand, a)).not.toBe(brand.safety)
      expect(areaSoft(brand, a)).not.toBe(brand.safety)
    }
  })
  it('keeps the area colour readable over its soft background', () => {
    for (const a of AREAS) {
      const c = contrast(areaColor(brand, a), areaSoft(brand, a))
      // Light-mode green, sky, orange and teal are under 3:1 even on plain white, so no tint can reach it.
      const reachable = contrast(areaColor(brand, a), brand.card) >= 3
      expect(c, a).toBeGreaterThanOrEqual(reachable ? 3 : 1.8)
    }
  })
  it('labels every area fill at 4.5:1 or more, white wherever white reaches it (Ruling R20)', () => {
    for (const a of AREAS) {
      const fill = areaColor(brand, a)
      expect(contrast(onArea(brand, a), fill), a).toBeGreaterThanOrEqual(4.5)
      if (contrast(palette.white, fill) >= 4.5) expect(onArea(brand, a), a).toBe(palette.white)
    }
  })
  it('keeps carbs and fat readable over their soft chip backgrounds', () => {
    for (const [macro, soft] of [['carbs', brand.carbsSoft], ['fat', brand.fatSoft]] as const) {
      const reachable = contrast(brand[macro], brand.card) >= 3
      expect(soft, macro).not.toBe(brand.card)
      expect(contrast(brand[macro], soft), macro).toBeGreaterThanOrEqual(reachable ? 3 : 1.8)
    }
  })
})
