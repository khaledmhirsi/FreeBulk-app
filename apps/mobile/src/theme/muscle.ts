import type { Step } from '../features/workouts/muscle-map-core'
import type { BrandColors } from './tokens'

const channels = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16))

/** `t` of `a` over `b`, rounded per channel. */
export function mixHex(a: string, b: string, t: number): string {
  const [x, y] = [channels(a), channels(b)]
  return `#${x.map((v, i) => Math.round(v * t + y[i]! * (1 - t)).toString(16).padStart(2, '0')).join('').toUpperCase()}`
}

export const stepFill = (theme: BrandColors, step: Step): string =>
  step === 0 ? theme.muscle.unfilled : theme.muscle.ramp[step - 1]!

export const stepLip = (theme: BrandColors, step: Step): string =>
  step === 0 ? theme.muscle.unfilledLip : theme.muscle.rampLip[step - 1]!

/** A step faded toward unfilled, for the muscles the map is not selecting. */
export const dimmedFill = (theme: BrandColors, step: Step): string =>
  mixHex(stepFill(theme, step), theme.muscle.unfilled, theme.muscle.dimKeep)
