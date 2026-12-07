import { useEffect } from 'react'
import { View } from 'react-native'
import Animated, { Easing, useAnimatedProps, useSharedValue, withTiming, type SharedValue } from 'react-native-reanimated'
import Svg, { Circle, G } from 'react-native-svg'
import { useMotionScale } from '../theme/ThemeProvider'
import { motion } from '../theme/tokens'

const AnimatedCircle = Animated.createAnimatedComponent(Circle)

export interface RingSpec {
  key: string
  /** eaten / target. Past 1 the ring keeps going round, Activity-style. */
  progress: number
  color: string
}

/**
 * Concentric rings in the style of Apple's Activity rings.
 *
 * Going past the target draws a second lap in the SAME colour with a soft shadow
 * under the leading cap — never a colour change, because "over" is a fact to
 * state, not a state to scold. HKActivityRingView is not used: its colours are
 * fixed (Move is red, and red is safety-only here).
 */
export function ActivityRings({
  rings,
  size,
  thickness,
  gap = 3,
  accessibilityLabel,
}: {
  rings: ReadonlyArray<RingSpec>
  size: number
  thickness: number
  gap?: number
  accessibilityLabel: string
}) {
  const motionScale = useMotionScale()
  const t = useSharedValue(motionScale === 0 ? 1 : 0)

  useEffect(() => {
    if (motionScale === 0) {
      t.value = 1
      return
    }
    t.value = 0
    t.value = withTiming(1, { duration: motion.ring, easing: Easing.out(Easing.cubic) })
  }, [motionScale, t])

  const c = size / 2
  return (
    <View
      style={{ width: size, height: size }}
      accessible
      accessibilityRole="image"
      accessibilityLabel={accessibilityLabel}
    >
      <Svg width={size} height={size}>
        <G rotation={-90} origin={`${c}, ${c}`}>
          {rings.map((ring, i) => {
            const r = c - thickness / 2 - i * (thickness + gap)
            if (r <= thickness / 2) return null
            return <Ring key={ring.key} ring={ring} r={r} c={c} thickness={thickness} t={t} />
          })}
        </G>
      </Svg>
    </View>
  )
}

function Ring({
  ring,
  r,
  c,
  thickness,
  t,
}: {
  ring: RingSpec
  r: number
  c: number
  thickness: number
  t: SharedValue<number>
}) {
  const circumference = 2 * Math.PI * r
  const p = Math.max(0, Number.isFinite(ring.progress) ? ring.progress : 0)
  const firstLap = Math.min(1, p)
  const overflow = Math.min(1, Math.max(0, p - 1))

  const firstProps = useAnimatedProps(() => ({
    strokeDashoffset: circumference * (1 - firstLap * t.value),
  }))
  const overflowProps = useAnimatedProps(() => ({
    strokeDashoffset: circumference * (1 - overflow * Math.max(0, t.value * 2 - 1)),
  }))
  const shadowProps = useAnimatedProps(() => ({ opacity: t.value > 0.97 ? 0.28 : 0 }))

  // Where the overflow lap's leading cap sits, for its shadow.
  const capAngle = 2 * Math.PI * overflow
  const capX = c + r * Math.cos(capAngle)
  const capY = c + r * Math.sin(capAngle)

  return (
    <G>
      <Circle cx={c} cy={c} r={r} stroke={ring.color} strokeOpacity={0.2} strokeWidth={thickness} fill="none" />
      {firstLap > 0 ? (
        <AnimatedCircle
          cx={c}
          cy={c}
          r={r}
          stroke={ring.color}
          strokeWidth={thickness}
          strokeLinecap="round"
          fill="none"
          strokeDasharray={`${circumference} ${circumference}`}
          animatedProps={firstProps}
        />
      ) : null}
      {overflow > 0 ? (
        <>
          <AnimatedCircle cx={capX} cy={capY} r={thickness / 2 + 1} fill="black" animatedProps={shadowProps} />
          <AnimatedCircle
            cx={c}
            cy={c}
            r={r}
            stroke={ring.color}
            strokeWidth={thickness}
            strokeLinecap="round"
            fill="none"
            strokeDasharray={`${circumference} ${circumference}`}
            animatedProps={overflowProps}
          />
        </>
      ) : null}
    </G>
  )
}
