import { useEffect } from 'react'
import { StyleSheet, View } from 'react-native'
import Animated, { Easing, interpolate, useAnimatedStyle, useSharedValue, withSequence, withTiming, type SharedValue } from 'react-native-reanimated'
import { areaColor } from '../../theme/area'
import { useMotionScale, useTheme } from '../../theme/ThemeProvider'

const RAYS = 8
const LONG = 6
const THICK = 2.5
/** From just outside the icon to about 14 pt further out. */
const FROM = 8
const TO = 22
const MS = 450

function Ray({ angle, t, color }: { angle: number; t: SharedValue<number>; color: string }) {
  const style = useAnimatedStyle(() => ({
    opacity: interpolate(t.value, [0, 0.4, 1], [1, 1, 0]),
    transform: [{ rotate: `${angle}rad` }, { translateY: -interpolate(t.value, [0, 1], [FROM, TO]) }],
  }))
  return <Animated.View style={[styles.ray, { backgroundColor: color }, style]} />
}

/**
 * Short lines that fly out from the water icon in every direction and fade: "+ Glass"'s quiet
 * reward. Laid over the icon, so nothing moves. Plays each time `fire` grows; none under Reduce Motion.
 */
export function WaterBurst({ fire }: { fire: number }) {
  const theme = useTheme()
  const motionScale = useMotionScale()
  // 1 is the end of a burst: the rays are out and faded, so at rest nothing shows.
  const t = useSharedValue(1)
  useEffect(() => {
    if (fire === 0 || motionScale === 0) return
    // A tap mid-burst starts a fresh one from the icon.
    t.value = withSequence(withTiming(0, { duration: 0 }), withTiming(1, { duration: MS, easing: Easing.out(Easing.quad) }))
  }, [fire, motionScale, t])
  const color = areaColor(theme, 'water')
  return (
    <View style={styles.centre} pointerEvents="none" importantForAccessibility="no-hide-descendants">
      {Array.from({ length: RAYS }, (_, i) => (
        <Ray key={i} angle={(i / RAYS) * 2 * Math.PI} t={t} color={color} />
      ))}
    </View>
  )
}

const styles = StyleSheet.create({
  // A point at the icon's centre; every ray is drawn around it.
  centre: { position: 'absolute', left: '50%', top: '50%', width: 0, height: 0 },
  ray: { position: 'absolute', left: -THICK / 2, top: -LONG / 2, width: THICK, height: LONG, borderRadius: THICK / 2 },
})
