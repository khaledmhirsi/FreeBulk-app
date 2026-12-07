import { useEffect, useState } from 'react'
import { AccessibilityInfo, Platform, Pressable, StyleSheet, View } from 'react-native'
import Animated, { Easing, runOnJS, useAnimatedStyle, useSharedValue, withSpring, withTiming, type SharedValue } from 'react-native-reanimated'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { FullWindowOverlay } from 'react-native-screens'
import { onLogChanged } from '../data/events'
import { setPreference } from '../data/repo'
import { loadToday } from '../data/today'
import { celebrationLine, shouldCelebrate } from '../features/game/celebration-core'
import { useMotionScale, useTheme } from '../theme/ThemeProvider'
import { motion } from '../theme/tokens'
import { CARD_RADIUS } from './Card'
import { haptics } from './haptics'
import { Icon } from './Icon'
import { StreakBadge } from './StreakBadge'
import { Text } from './Text'

const SHOW_MS = 2000
const SPARKS = 10
/** How far the sparkles fly from the centre, in points. */
const REACH = 140

interface Moment {
  id: number
  streak: number
  line: string
}

/**
 * The protein moment: once a day, on the log that carries today's protein across the target.
 * Mounted once at the root, after the database is open.
 */
export function CelebrationHost() {
  const [moment, setMoment] = useState<Moment | null>(null)

  useEffect(() => {
    let alive = true
    let seq = 0
    // Today's protein at the last read. The first read only sets it, so opening the app over target never fires.
    let last: { date: string; protein: number } | null = null
    // The saved celebratedOn is best effort: if that write fails, this still keeps it to once a day.
    let firedOn = ''
    const check = async () => {
      const mine = ++seq
      const s = await loadToday()
      if (!alive || mine !== seq) return
      const before = last
      last = { date: s.date, protein: s.totals.protein_g }
      // No read yet today: its "before" is unknown, so this read is a baseline too.
      if (before?.date !== s.date || firedOn === s.date) return
      const fire = shouldCelebrate({
        date: s.date,
        isToday: s.isToday,
        proteinBefore: before.protein,
        proteinAfter: s.totals.protein_g,
        target: s.goal?.protein_g ?? null,
        celebratedOn: s.prefs.celebratedOn,
      })
      if (!fire) return
      firedOn = s.date
      void setPreference('celebratedOn', s.date).catch(() => undefined)
      const line = celebrationLine(s.proteinStreak)
      haptics.success()
      AccessibilityInfo.announceForAccessibility(line)
      setMoment({ id: Date.now(), streak: s.proteinStreak, line })
    }
    const run = () => void check().catch(() => undefined)
    run()
    const off = onLogChanged(run)
    return () => {
      alive = false
      off()
    }
  }, [])

  if (!moment) return null
  const overlay = <Overlay key={moment.id} moment={moment} onDone={() => setMoment(null)} />
  // iOS: its own window, so it shows over a sheet too. Android's screens and sheets share the root view.
  return Platform.OS === 'ios' ? <FullWindowOverlay>{overlay}</FullWindowOverlay> : overlay
}

function Overlay({ moment, onDone }: { moment: Moment; onDone: () => void }) {
  const theme = useTheme()
  const still = useMotionScale() === 0
  const insets = useSafeAreaInsets()
  const shown = useSharedValue(0)
  const burst = useSharedValue(0)

  const hide = () => {
    shown.value = withTiming(0, { duration: motion.fast }, (done) => {
      if (done) runOnJS(onDone)()
    })
  }

  // Once per moment (the overlay is keyed by it). Reduce Motion: a fade, no spring and no burst.
  useEffect(() => {
    shown.value = still ? withTiming(1, { duration: motion.base }) : withSpring(1, { damping: 14, stiffness: 220 })
    if (!still) burst.value = withTiming(1, { duration: motion.reveal * 2, easing: Easing.out(Easing.cubic) })
    const timer = setTimeout(hide, SHOW_MS)
    return () => clearTimeout(timer)
  }, [])

  const cardStyle = useAnimatedStyle(() => ({
    opacity: Math.min(1, shown.value),
    transform: still ? [] : [{ scale: 0.85 + 0.15 * shown.value }],
  }))

  return (
    <View style={styles.fill} pointerEvents="box-none">
      {still ? null : (
        <View style={styles.center} pointerEvents="none">
          {Array.from({ length: SPARKS }, (_, i) => (
            <Spark key={i} index={i} burst={burst} color={theme.protein} />
          ))}
        </View>
      )}
      <View style={still ? [styles.top, { paddingTop: insets.top + 8 }] : styles.center} pointerEvents="box-none">
        <Animated.View style={cardStyle}>
          <Pressable
            onPress={hide}
            accessibilityRole="button"
            accessibilityLabel={moment.line}
            accessibilityHint="Dismisses"
            style={[styles.card, { backgroundColor: theme.bgElevated, borderColor: theme.border }]}
          >
            {moment.streak > 0 ? <StreakBadge days={moment.streak} /> : null}
            <Text variant="title2" weight="700" align="center">
              {moment.line}
            </Text>
          </Pressable>
        </Animated.View>
      </View>
    </View>
  )
}

function Spark({ index, burst, color }: { index: number; burst: SharedValue<number>; color: string }) {
  const angle = (index / SPARKS) * 2 * Math.PI
  // Alternate near and far, big and small, so the burst is not a perfect ring.
  const reach = index % 2 ? REACH * 0.7 : REACH
  const style = useAnimatedStyle(() => ({
    opacity: 1 - burst.value,
    transform: [
      { translateX: Math.cos(angle) * reach * burst.value },
      { translateY: Math.sin(angle) * reach * burst.value },
      { scale: 0.5 + burst.value },
    ],
  }))
  return (
    <Animated.View style={[styles.spark, style]}>
      <Icon name="sparkles" size={index % 2 ? 18 : 26} color={color} />
    </Animated.View>
  )
}

const styles = StyleSheet.create({
  // zIndex and elevation: on Android this paints over the Stack's screens, which come before it.
  fill: { ...StyleSheet.absoluteFill, zIndex: 100, elevation: 100 },
  center: { ...StyleSheet.absoluteFill, alignItems: 'center', justifyContent: 'center' },
  top: { ...StyleSheet.absoluteFill, alignItems: 'center', justifyContent: 'flex-start' },
  spark: { position: 'absolute' },
  card: {
    alignItems: 'center',
    gap: 8,
    maxWidth: 340,
    marginHorizontal: 24,
    paddingVertical: 20,
    paddingHorizontal: 24,
    borderRadius: CARD_RADIUS,
    borderCurve: 'continuous',
    borderWidth: StyleSheet.hairlineWidth,
    elevation: 8,
  },
})
