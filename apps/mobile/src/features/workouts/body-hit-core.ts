/** Tap resolution and placement maths for the body figures. Pure: no React Native or Expo imports. */
import { BODY_ART } from './body-art'
import type { ArtView } from './body-art'
import type { Region } from './muscles'

export const HIT_RADIUS = 24
export const FIGURE_GAP = 8

export interface FigureLayout {
  height: number
}

const [VX, VY, VW, VH] = [BODY_ART.viewBox[0], BODY_ART.viewBox[1], BODY_ART.viewBox[2], BODY_ART.viewBox[3]]

export const figureWidth = (height: number): number => (height * VW) / VH

interface Piece {
  poly: number[]
  x0: number
  x1: number
  y0: number
  y1: number
}

const QUAD_STEPS = 4

/** Flatten one M/Q/Z path into a polygon (flat x,y list) with its bounding box. */
function flatten(d: string): Piece {
  const poly: number[] = []
  let cx = 0
  let cy = 0
  for (const [, cmd, args] of d.matchAll(/([MQZ])([^MQZ]*)/g)) {
    const n = (args!.match(/-?\d+(?:\.\d+)?/g) ?? []).map(Number)
    if (cmd === 'M') {
      cx = n[0]!
      cy = n[1]!
      poly.push(cx, cy)
    } else if (cmd === 'Q') {
      for (let i = 0; i + 3 < n.length; i += 4) {
        const [qx, qy, ex, ey] = [n[i]!, n[i + 1]!, n[i + 2]!, n[i + 3]!]
        for (let s = 1; s <= QUAD_STEPS; s++) {
          const t = s / QUAD_STEPS
          const u = 1 - t
          poly.push(u * u * cx + 2 * u * t * qx + t * t * ex, u * u * cy + 2 * u * t * qy + t * t * ey)
        }
        cx = ex
        cy = ey
      }
    }
  }
  let [x0, x1, y0, y1] = [Infinity, -Infinity, Infinity, -Infinity]
  for (let i = 0; i < poly.length; i += 2) {
    x0 = Math.min(x0, poly[i]!)
    x1 = Math.max(x1, poly[i]!)
    y0 = Math.min(y0, poly[i + 1]!)
    y1 = Math.max(y1, poly[i + 1]!)
  }
  return { poly, x0, x1, y0, y1 }
}

function inside(p: Piece, x: number, y: number): boolean {
  if (x < p.x0 || x > p.x1 || y < p.y0 || y > p.y1) return false
  const a = p.poly
  let c = false
  for (let i = 0, j = a.length - 2; i < a.length; j = i, i += 2) {
    const [xi, yi, xj, yj] = [a[i]!, a[i + 1]!, a[j]!, a[j + 1]!]
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) c = !c
  }
  return c
}

type Flat = { region: Region; pieces: Piece[] }[]
interface FlatView {
  regions: Flat
  blocked: Piece[]
}

const flatView = (v: ArtView): FlatView => ({
  regions: v.regions.map((r) => ({ region: r.region, pieces: r.d.map(flatten) })),
  blocked: v.skin.filter(([p]) => p === 'head' || p === 'hands' || p === 'feet').flatMap(([, ds]) => ds.map(flatten)),
})
const VIEWS: readonly FlatView[] = [flatView(BODY_ART.front), flatView(BODY_ART.back)]

/** Figure i's left edge in pt. */
const offsetX = (i: number, h: number): number => i * (figureWidth(h) + FIGURE_GAP)

/** Every piece's bbox centre (viewBox units), for the nearest-muscle fallback. */
const CENTRES = VIEWS.flatMap((v, view) =>
  v.regions.flatMap((g) => g.pieces.map((p) => ({ region: g.region, view, vx: (p.x0 + p.x1) / 2, vy: (p.y0 + p.y1) / 2 }))),
)

const centreOf = (p: Piece) => ({ x: (p.x0 + p.x1) / 2, y: (p.y0 + p.y1) / 2 })

const toPt = (vx: number, vy: number, i: number, h: number) => ({
  x: (vx - VX) * (h / VH) + offsetX(i, h),
  y: (vy - VY) * (h / VH),
})

export function resolveTap(x: number, y: number, layout: FigureLayout): Region | null {
  const h = layout.height
  const k = VH / h
  const local = VIEWS.map((_, i) => ({ vx: (x - offsetX(i, h)) * k + VX, vy: y * k + VY }))
  for (const [i, v] of VIEWS.entries()) {
    const { vx, vy } = local[i]!
    for (let r = v.regions.length - 1; r >= 0; r--) {
      if (v.regions[r]!.pieces.some((p) => inside(p, vx, vy))) return v.regions[r]!.region
    }
  }
  for (const [i, v] of VIEWS.entries()) {
    if (v.blocked.some((p) => inside(p, local[i]!.vx, local[i]!.vy))) return null
  }
  let best: Region | null = null
  let bestD = HIT_RADIUS * HIT_RADIUS
  for (const c of CENTRES) {
    const dx = (c.vx - VX) * (h / VH) + offsetX(c.view, h) - x
    const dy = (c.vy - VY) * (h / VH) - y
    const d = dx * dx + dy * dy
    if (d <= bestD) {
      bestD = d
      best = c.region
    }
  }
  return best
}

export function regionCentre(region: Region, layout: FigureLayout): { x: number; y: number } {
  let best: { p: Piece; i: number } | null = null
  for (const [i, v] of VIEWS.entries()) {
    for (const g of v.regions) {
      if (g.region !== region) continue
      for (const p of g.pieces) {
        const area = (p.x1 - p.x0) * (p.y1 - p.y0)
        if (!best || area > (best.p.x1 - best.p.x0) * (best.p.y1 - best.p.y0)) best = { p, i }
      }
    }
  }
  const c = centreOf(best!.p)
  return toPt(c.x, c.y, best!.i, layout.height)
}

/** The highest point of the region on either figure, in pt from the figures' top. */
export function regionTop(region: Region, layout: FigureLayout): number {
  let y0 = Infinity
  for (const v of VIEWS) for (const g of v.regions) if (g.region === region) for (const p of g.pieces) y0 = Math.min(y0, p.y0)
  return (y0 - VY) * (layout.height / VH)
}

export function regionBottom(region: Region, layout: FigureLayout): number {
  let y1 = -Infinity
  for (const v of VIEWS) for (const g of v.regions) if (g.region === region) for (const p of g.pieces) y1 = Math.max(y1, p.y1)
  return (y1 - VY) * (layout.height / VH)
}

/** Points on a 1 pt grid (-24 to the figures' extent + 24) that resolve to the region, in pt squared. */
export function hitArea(region: Region, layout: FigureLayout): number {
  const w = 2 * figureWidth(layout.height) + FIGURE_GAP
  let n = 0
  for (let x = -HIT_RADIUS; x <= w + HIT_RADIUS; x++) {
    for (let y = -HIT_RADIUS; y <= layout.height + HIT_RADIUS; y++) if (resolveTap(x, y, layout) === region) n++
  }
  return n
}
