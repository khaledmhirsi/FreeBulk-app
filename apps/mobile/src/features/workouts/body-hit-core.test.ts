import { describe, expect, it } from 'vitest'
import { BODY_ART } from './body-art'
import { FIGURE_GAP, figureWidth, hitArea, regionBottom, regionCentre, regionTop, resolveTap } from './body-hit-core'
import { REGIONS } from './muscles'

const [VX, VY] = [BODY_ART.viewBox[0], BODY_ART.viewBox[1]]

function points(d: string): number[][] {
  const n = d.match(/-?\d+(?:\.\d+)?/g)!.map(Number)
  const out: number[][] = []
  for (let i = 0; i + 1 < n.length; i += 2) out.push([n[i]!, n[i + 1]!])
  return out
}

/** Bounding box of a path in viewBox units. */
function bbox(d: string) {
  const p = points(d)
  const xs = p.map((q) => q[0]!)
  const ys = p.map((q) => q[1]!)
  return { x0: Math.min(...xs), x1: Math.max(...xs), y0: Math.min(...ys), y1: Math.max(...ys) }
}

describe('body hit core', () => {
  const layout = { height: 286 }
  const scale = layout.height / BODY_ART.viewBox[3]

  it('resolves the centre of every region to that region', () => {
    for (const h of [286, 300, 314, 146]) {
      for (const r of REGIONS) {
        const c = regionCentre(r, { height: h })
        expect(resolveTap(c.x, c.y, { height: h }), `${r} at ${h}`).toBe(r)
      }
    }
  })

  it('forgives a tap 8 pt left of the front calf', () => {
    const b = bbox(BODY_ART.front.regions.find((g) => g.region === 'calves')!.d.reduce((a, d) => (bbox(d).x0 < bbox(a).x0 ? d : a)))
    const x = (b.x0 - VX) * scale - 8
    const y = (((b.y0 + b.y1) / 2) - VY) * scale
    expect(resolveTap(x, y, layout)).toBe('calves')
  })

  it('misses the head, hands, feet and empty space', () => {
    for (const part of ['head', 'hands', 'feet'] as const) {
      const d = BODY_ART.front.skin.find(([p]) => p === part)![1][0]!
      const b = bbox(d)
      const x = ((b.x0 + b.x1) / 2 - VX) * scale
      const y = ((b.y0 + b.y1) / 2 - VY) * scale
      expect(resolveTap(x, y, layout), part).toBeNull()
    }
    expect(resolveTap(-20, -20, layout)).toBeNull()
    expect(resolveTap(2 * figureWidth(286) + FIGURE_GAP + 30, 143, layout)).toBeNull()
  })

  it('gives every region a usable target at 286', () => {
    const small = ['upperBack', 'chest', 'lowerBack', 'lats', 'biceps']
    for (const r of REGIONS) {
      const area = hitArea(r, layout)
      expect(area, r).toBeGreaterThanOrEqual(784)
      if (!small.includes(r)) expect(area, r).toBeGreaterThanOrEqual(1936)
    }
  }, 20_000)

  it('knows where a muscle ends', () => {
    expect(regionBottom('calves', layout)).toBeGreaterThan(regionBottom('quads', layout))
    expect(regionTop('calves', layout)).toBeGreaterThan(regionTop('quads', layout))
    for (const r of REGIONS) expect(regionTop(r, layout), r).toBeLessThan(regionBottom(r, layout))
  })
})
