import { useMemo, useRef } from 'react'
import { StyleSheet, View } from 'react-native'
import { Gesture, GestureDetector } from 'react-native-gesture-handler'
import { runOnJS } from 'react-native-reanimated'
import Svg, { Circle, Line, Path } from 'react-native-svg'
import { areaColor, areaSoft } from '../../theme/area'
import { useTheme } from '../../theme/ThemeProvider'
import { palette } from '../../theme/tokens'
import { haptics } from '../../ui/haptics'
import { Icon, type IconName } from '../../ui/Icon'
import { Text } from '../../ui/Text'
import { angleToMinutes, crossesHalfHour, formatClock, formatDuration, sleepMinutes, snapMinutes } from './sleep-core'

const SIZE = 264
const HANDLE = 44
const RING = 30
const C = SIZE / 2
/** The ring's centre line. The handles ride on it and stay inside the square. */
const R = (SIZE - HANDLE) / 2
/** How far from the centre line, or from a handle's centre, a touch still counts as on it. */
const GRAB = HANDLE / 2 + 6
const LABEL_R = R - HANDLE / 2 - 12
const LABEL_W = 24
const LABEL_H = 16
/** The text in the middle keeps clear of the hour labels. */
const CENTRE = 2 * (LABEL_R - LABEL_W / 2)
/** A touch that travels less than this is a tap, not a drag. */
const TAP_SLOP = 6
/** One step of the accessibility increment and decrement. */
const STEP_MIN = 15
const HOURS = Array.from({ length: 24 }, (_, h) => h)

/** Where a time of day sits on the dial: 00:00 at the top, clockwise. */
function point(min: number, r = R): { x: number; y: number } {
  const a = (min / 1440) * 2 * Math.PI
  return { x: C + r * Math.sin(a), y: C - r * Math.cos(a) }
}

interface Drag {
  target: 'bed' | 'wake' | 'arc' | null
  x: number
  y: number
  /** The touch's own reading on the dial when it landed, so a handle never jumps to the finger. */
  at: number
  bed0: number
  wake0: number
  bed: number
  wake: number
  moved: boolean
}

function Handle({
  min,
  icon,
  label,
  onStep,
}: {
  min: number
  icon: IconName
  label: string
  onStep: (by: number) => void
}) {
  const p = point(min)
  return (
    <View
      style={[styles.handle, { left: p.x - HANDLE / 2, top: p.y - HANDLE / 2 }]}
      accessible
      accessibilityRole="adjustable"
      accessibilityLabel={label}
      accessibilityValue={{ text: formatClock(min) }}
      accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
      onAccessibilityAction={(e) => onStep(e.nativeEvent.actionName === 'increment' ? STEP_MIN : -STEP_MIN)}
    >
      <Icon name={icon} size={20} color={palette.white} weight="semibold" />
    </View>
  )
}

/**
 * A night on a 24 hour dial: drag the moon for bedtime, the sun for wake time, or the arc between
 * them to move the whole night. Times snap to 5 minutes. The dial holds no state: `onDrag` follows
 * the finger, `onRelease` is the one write, `onCancel` means the touch was taken away.
 */
export function SleepDial({
  bedMin,
  wakeMin,
  muted = false,
  onDrag,
  onRelease,
  onCancel,
}: {
  bedMin: number
  wakeMin: number
  /** Nothing is saved for this night yet: the arc is grey and the centre invites a drag. */
  muted?: boolean
  onDrag: (bedMin: number, wakeMin: number) => void
  onRelease: (bedMin: number, wakeMin: number) => void
  onCancel: () => void
}) {
  const theme = useTheme()
  // The gesture is built once and reads the latest times and callbacks from here.
  const live = useRef({ bedMin, wakeMin, onDrag, onRelease, onCancel })
  live.current = { bedMin, wakeMin, onDrag, onRelease, onCancel }
  const drag = useRef<Drag | null>(null)

  const pan = useMemo(() => {
    const begin = (x: number, y: number) => {
      const { bedMin: bed, wakeMin: wake } = live.current
      const toBed = Math.hypot(x - point(bed).x, y - point(bed).y)
      const toWake = Math.hypot(x - point(wake).x, y - point(wake).y)
      const at = angleToMinutes(x - C, y - C)
      const onRing = Math.abs(Math.hypot(x - C, y - C) - R) <= GRAB
      const target =
        Math.min(toBed, toWake) <= GRAB
          ? toBed <= toWake
            ? 'bed'
            : 'wake'
          : onRing && sleepMinutes(bed, at) < sleepMinutes(bed, wake)
            ? 'arc'
            : null
      drag.current = { target, x, y, at, bed0: bed, wake0: wake, bed, wake, moved: false }
    }
    const move = (x: number, y: number) => {
      const d = drag.current
      if (!d?.target) return
      if (!d.moved && Math.hypot(x - d.x, y - d.y) < TAP_SLOP) return
      const by = angleToMinutes(x - C, y - C) - d.at
      const bed = d.target === 'wake' ? d.bed0 : snapMinutes(d.bed0 + by)
      // The arc keeps the night's length; a handle leaves the other one where it is.
      const wake = d.target === 'bed' ? d.wake0 : d.target === 'wake' ? snapMinutes(d.wake0 + by) : snapMinutes(bed + sleepMinutes(d.bed0, d.wake0), 1)
      // A night has a length: one handle never lands on the other.
      if (bed === wake || (bed === d.bed && wake === d.wake)) return
      // A handle dragged across the other one would flip the night to nearly 24 h: it stops there instead.
      if (d.target !== 'arc' && Math.abs(sleepMinutes(bed, wake) - sleepMinutes(d.bed, d.wake)) > 12 * 60) return
      if (d.target === 'wake' ? crossesHalfHour(d.wake, wake) : crossesHalfHour(d.bed, bed)) haptics.selection()
      d.bed = bed
      d.wake = wake
      d.moved = true
      live.current.onDrag(bed, wake)
    }
    const end = (success: boolean) => {
      const d = drag.current
      drag.current = null
      if (!d?.moved) return
      if (success) live.current.onRelease(d.bed, d.wake)
      else live.current.onCancel()
    }
    // Distance 0: the pan takes the touch on its first movement, before the page's scroll view can
    // (that needs about 8 dp), so a drag that starts on the ring never scrolls the page. A touch
    // that lands off the ring fails the pan at once and the page scrolls as usual. Failing a gesture
    // from a touch callback only works on the UI thread, so these callbacks are worklets.
    return Gesture.Pan()
      .minDistance(0)
      .onTouchesDown((e, manager) => {
        'worklet'
        const t = e.allTouches[0]
        if (e.numberOfTouches === 1 && t && Math.abs(Math.hypot(t.x - C, t.y - C) - R) > GRAB) manager.fail()
      })
      .onBegin((e) => {
        'worklet'
        runOnJS(begin)(e.x, e.y)
      })
      .onUpdate((e) => {
        'worklet'
        runOnJS(move)(e.x, e.y)
      })
      .onFinalize((_e, success) => {
        'worklet'
        runOnJS(end)(success)
      })
  }, [])

  /** The accessibility step: one handle moves 15 minutes and the night is saved. */
  const step = (which: 'bed' | 'wake', by: number) => {
    const bed = which === 'bed' ? snapMinutes(bedMin + by) : bedMin
    const wake = which === 'wake' ? snapMinutes(wakeMin + by) : wakeMin
    if (bed !== wake) onRelease(bed, wake)
  }

  const length = sleepMinutes(bedMin, wakeMin)
  const from = point(bedMin)
  const to = point(wakeMin)
  const fill = muted ? theme.neutral : areaColor(theme, 'sleep')
  // Material You's outline on Android. iOS's is a dynamic system colour, so the drawing uses the SVG-safe neutral.
  const outline = typeof theme.textFaint === 'string' ? theme.textFaint : theme.inkMuted

  return (
    <GestureDetector gesture={pan}>
      <View style={styles.dial}>
        <View style={[styles.track, { borderColor: areaSoft(theme, 'sleep') }]} />
        <Svg width={SIZE} height={SIZE} style={StyleSheet.absoluteFill}>
          {HOURS.map((h) => {
            const half = h % 6 === 0 ? 7 : 4
            const a = point(h * 60, R - half)
            const b = point(h * 60, R + half)
            return <Line key={h} x1={a.x} y1={a.y} x2={b.x} y2={b.y} stroke={outline} strokeOpacity={0.5} strokeWidth={1.5} strokeLinecap="round" />
          })}
          <Path
            d={`M ${from.x} ${from.y} A ${R} ${R} 0 ${length > 720 ? 1 : 0} 1 ${to.x} ${to.y}`}
            stroke={fill}
            strokeOpacity={muted ? 0.5 : 1}
            strokeWidth={RING}
            strokeLinecap="round"
            fill="none"
          />
          {/* The handles' discs are drawn here; the views above them carry the icon and the accessibility. */}
          <Circle cx={from.x} cy={from.y} r={HANDLE / 2 - 1} fill={fill} stroke={theme.card} strokeWidth={2} />
          <Circle cx={to.x} cy={to.y} r={HANDLE / 2 - 1} fill={fill} stroke={theme.card} strokeWidth={2} />
        </Svg>
        {[0, 6, 12, 18].map((h) => {
          const p = point(h * 60, LABEL_R)
          return (
            <Text
              key={h}
              variant="caption2"
              tone="tertiary"
              tabular
              align="center"
              maxFontSizeMultiplier={1.2}
              accessible={false}
              importantForAccessibility="no"
              style={[styles.label, { left: p.x - LABEL_W / 2, top: p.y - LABEL_H / 2 }]}
            >
              {String(h).padStart(2, '0')}
            </Text>
          )
        })}
        <View style={styles.centre} accessible accessibilityLabel={muted ? 'Drag to set' : `${formatDuration(length)} asleep`}>
          {/* A fixed circle to fit: the text shrinks to its width and its scaling is capped. */}
          <Text
            rounded
            tabular
            weight="700"
            tone={muted ? 'secondary' : 'primary'}
            numberOfLines={1}
            adjustsFontSizeToFit
            minimumFontScale={0.7}
            maxFontSizeMultiplier={1.2}
            style={styles.duration}
          >
            {muted ? 'Drag to set' : formatDuration(length)}
          </Text>
          {muted ? null : (
            <Text variant="subheadline" tone="secondary" maxFontSizeMultiplier={1.2}>
              asleep
            </Text>
          )}
        </View>
        <Handle min={bedMin} icon="moon" label="Bedtime" onStep={(by) => step('bed', by)} />
        <Handle min={wakeMin} icon="sun" label="Wake Time" onStep={(by) => step('wake', by)} />
      </View>
    </GestureDetector>
  )
}

const styles = StyleSheet.create({
  dial: { width: SIZE, height: SIZE },
  track: {
    position: 'absolute',
    left: C - R - RING / 2,
    top: C - R - RING / 2,
    width: 2 * R + RING,
    height: 2 * R + RING,
    borderRadius: R + RING / 2,
    borderWidth: RING,
  },
  label: { position: 'absolute', width: LABEL_W, height: LABEL_H },
  centre: { position: 'absolute', left: C - CENTRE / 2, top: C - CENTRE / 2, width: CENTRE, height: CENTRE, alignItems: 'center', justifyContent: 'center' },
  duration: { alignSelf: 'stretch', fontSize: 24, textAlign: 'center' },
  handle: { position: 'absolute', width: HANDLE, height: HANDLE, alignItems: 'center', justifyContent: 'center' },
})
