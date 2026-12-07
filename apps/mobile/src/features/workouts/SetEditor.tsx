import { useEffect, useState } from 'react'
import { Platform, Pressable, StyleSheet, View } from 'react-native'
import Animated, { useAnimatedProps, useSharedValue, withTiming } from 'react-native-reanimated'
import Svg, { Rect } from 'react-native-svg'
import { EditableValue, RulerPicker } from '../../components/onboarding/Controls'
import type { Units } from '../../data/preferences-core'
import { useMotionScale, useTheme } from '../../theme/ThemeProvider'
import { motion, svgShade, svgShine } from '../../theme/tokens'
import type { Theme } from '../../theme/types'
import { Button } from '../../ui/Button'
import { Metric } from '../../ui/Card'
import { haptics } from '../../ui/haptics'
import { Icon } from '../../ui/Icon'
import { Text } from '../../ui/Text'
import {
  dumbbellTier,
  fromDisplayWeight,
  plateSize,
  platesPerSide,
  REPS_MAX,
  REPS_MIN,
  snapWeight,
  stackPins,
  toDisplayWeight,
  weightFromRuler,
  WEIGHT_SCALE,
  type Equipment,
  type PlateLoad,
  type WeightScale,
  type WorkoutSet,
} from './workout-core'

const IOS = Platform.OS === 'ios'
const AnimatedRect = Animated.createAnimatedComponent(Rect)

const BAR_H = 96
/** The bar between the sleeves, the thicker sleeves the plates slide onto, and the collar each sleeve starts with. */
const SHAFT_H = 8
const SLEEVE_H = 14
const COLLAR_W = 10
const COLLAR_H = 32
const PLATE_GAP = 2
/** A barbell as wide as the card reads as a line with plates at its ends: it is drawn compact and centred. */
const BARBELL_MAX_W = 320
/** The ruler's own ticks are 76 tall; the rest of its fixed 150 is room this card does not need. */
const RULER_H = 84
const STEP_BUTTON = 48

/** One tint per plate size, biggest first: the theme's own tints, each clear of the card in light and dark. */
const plateTints = (theme: Theme): string[] => [theme.indigo, theme.goal, theme.activity, theme.nutrition, theme.body, theme.fat, theme.inkMuted]

/** A plate grows out of the bar when it is put on. Under Reduce Motion it is simply there. */
function Plate({ x, width, height, fill, edge }: { x: number; width: number; height: number; fill: string; edge: string }) {
  const motionScale = useMotionScale()
  const grown = useSharedValue(motionScale === 0 ? 1 : 0)
  useEffect(() => {
    grown.value = withTiming(1, { duration: motion.fast * motionScale })
  }, [grown, motionScale])
  const props = useAnimatedProps(() => ({ y: (BAR_H - height * grown.value) / 2, height: height * grown.value }))
  // The thin edge keeps a light plate (orange, green) defined on a white card.
  return <AnimatedRect x={x} width={width} rx={4} fill={fill} stroke={edge} strokeOpacity={0.2} strokeWidth={1} animatedProps={props} />
}

/**
 * The barbell for a weight: the bar, its two sleeves with their collars, and on each side the
 * plates that make the weight, biggest nearest the middle. Under the bar's own weight it is drawn empty.
 */
function Barbell({ width, load, scale }: { width: number; load: PlateLoad; scale: WeightScale }) {
  const theme = useTheme()
  const tints = plateTints(theme)
  const total = Math.min(width, BARBELL_MAX_W)
  const left = (width - total) / 2
  const sleeve = total * 0.38
  const sized = load.plates.map((plate) => ({ plate, ...plateSize(plate, scale.plates) }))
  // A very heavy bar holds more plates than the sleeve is long: they are drawn thinner, never past its end.
  const room = sleeve - COLLAR_W - PLATE_GAP - 4
  const needed = sized.reduce((a, p) => a + p.w, 0) + PLATE_GAP * Math.max(0, sized.length - 1)
  const squeeze = Math.min(1, room / Math.max(needed, 1))

  // Laid out on the left, outward from the collar; the right side is the mirror image.
  let edge = left + sleeve - COLLAR_W - PLATE_GAP
  const plates = sized.map((p, i) => {
    const w = p.w * squeeze
    const x = edge - w
    edge = x - PLATE_GAP * squeeze
    return { key: `${i}-${p.plate}`, x, w, h: p.h, fill: tints[scale.plates.indexOf(p.plate)] ?? theme.inkMuted }
  })
  const mid = BAR_H / 2

  return (
    <View accessible={false} importantForAccessibility="no-hide-descendants">
      <Svg width={width} height={BAR_H}>
        <Rect x={left + sleeve - 1} y={mid - SHAFT_H / 2} width={total - 2 * sleeve + 2} height={SHAFT_H} fill={theme.neutral} />
        {[left, left + total - sleeve].map((x) => (
          <Rect key={x} x={x} y={mid - SLEEVE_H / 2} width={sleeve} height={SLEEVE_H} rx={4} fill={theme.neutral} />
        ))}
        {[left + sleeve - COLLAR_W, left + total - sleeve].map((x) => (
          <Rect key={x} x={x} y={mid - COLLAR_H / 2} width={COLLAR_W} height={COLLAR_H} rx={3} fill={theme.inkMuted} />
        ))}
        {plates.map((p) => (
          <Plate key={`l${p.key}`} x={p.x} width={p.w} height={p.h} fill={p.fill} edge={theme.ink} />
        ))}
        {plates.map((p) => (
          <Plate key={`r${p.key}`} x={width - p.x - p.w} width={p.w} height={p.h} fill={p.fill} edge={theme.ink} />
        ))}
      </Svg>
    </View>
  )
}

/** A dumbbell head: a chunky rounded block with a darker lip under it and a light face on top. It eases to a new size. */
function Head({ x, w, h, fill }: { x: number; w: number; h: number; fill: string }) {
  const motionScale = useMotionScale()
  const sw = useSharedValue(w)
  const sh = useSharedValue(h)
  useEffect(() => {
    sw.value = withTiming(w, { duration: motion.fast * motionScale })
    sh.value = withTiming(h, { duration: motion.fast * motionScale })
  }, [w, h, sw, sh, motionScale])
  // The left head grows outward from the handle, so its x moves with its width; the right one stays put.
  const outward = x < 0
  const at = Math.abs(x)
  const body = useAnimatedProps(() => ({ x: outward ? at - sw.value : at, y: (BAR_H - sh.value) / 2 - 2, width: sw.value, height: sh.value }))
  const lip = useAnimatedProps(() => ({ x: outward ? at - sw.value : at, y: (BAR_H - sh.value) / 2 + 3, width: sw.value, height: sh.value }))
  const face = useAnimatedProps(() => ({ x: (outward ? at - sw.value : at) + 4, y: (BAR_H - sh.value) / 2 + 3, width: Math.max(0, sw.value - 8), height: sh.value * 0.3 }))
  return (
    <>
      <AnimatedRect rx={9} fill={svgShade} fillOpacity={0.28} animatedProps={lip} />
      <AnimatedRect rx={9} fill={fill} animatedProps={body} />
      <AnimatedRect rx={5} fill={svgShine} fillOpacity={0.22} animatedProps={face} />
    </>
  )
}

/** One dumbbell for a dumbbell lift: the handle, and a head on each end that grows and changes colour with the weight. */
function Dumbbell({ width, kg }: { width: number; kg: number }) {
  const theme = useTheme()
  const t = Math.min(1, Math.max(0, kg / 50))
  const w = 24 + 26 * t
  const h = 44 + 44 * t
  const handle = Math.min(width, 300) * 0.3
  const cx = width / 2
  const fill = plateTints(theme)[dumbbellTier(kg)] ?? theme.inkMuted
  const mid = BAR_H / 2
  return (
    <View accessible={false} importantForAccessibility="no-hide-descendants">
      <Svg width={width} height={BAR_H}>
        <Rect x={cx - handle / 2 - 6} y={mid - 7} width={handle + 12} height={14} rx={7} fill={theme.neutral} />
        {[-2, -1, 0, 1, 2].map((i) => (
          <Rect key={i} x={cx + i * 9 - 1.5} y={mid - 5} width={3} height={10} rx={1.5} fill={theme.inkMuted} fillOpacity={0.5} />
        ))}
        {/* A negative x marks the left head, which grows to the left of the handle. */}
        <Head x={-(cx - handle / 2)} w={w} h={h} fill={fill} />
        <Head x={cx + handle / 2} w={w} h={h} fill={fill} />
      </Svg>
    </View>
  )
}

const STACK_PLATES = 10
const STACK_MAX = { kg: 100, lb: 220 }

/** A machine's pin stack: the plates the pin lifts are lit, the rest stay grey, and the pin sits under the last one lifted. */
function Stack({ width, weight, unit }: { width: number; weight: number; unit: 'kg' | 'lb' }) {
  const theme = useTheme()
  const lit = stackPins(weight, STACK_MAX[unit], STACK_PLATES)
  const plateW = 132
  const left = (width - plateW) / 2
  const plateH = 6
  const gap = 2.4
  const top = (BAR_H - STACK_PLATES * plateH - (STACK_PLATES - 1) * gap) / 2
  const pinY = lit > 0 ? top + (lit - 1) * (plateH + gap) + plateH / 2 : null
  return (
    <View accessible={false} importantForAccessibility="no-hide-descendants">
      <Svg width={width} height={BAR_H}>
        <Rect x={width / 2 - 2} y={2} width={4} height={BAR_H - 4} rx={2} fill={theme.neutral} />
        {Array.from({ length: STACK_PLATES }, (_, i) => (
          <Rect key={i} x={left} y={top + i * (plateH + gap)} width={plateW} height={plateH} rx={3} fill={i < lit ? theme.activity : theme.track} />
        ))}
        {pinY != null ? <Rect x={left + plateW + 6} y={pinY - 4} width={22} height={8} rx={4} fill={theme.ink} fillOpacity={0.7} /> : null}
      </Svg>
    </View>
  )
}

/** A round 48 dp step button with a house icon. */
function StepButton({ icon, label, disabled, onPress }: { icon: 'minus' | 'plus'; label: string; disabled: boolean; onPress: () => void }) {
  const theme = useTheme()
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled }}
      android_ripple={{ color: theme.border as string, borderless: true, radius: STEP_BUTTON / 2 }}
      style={({ pressed }) => [styles.step, { backgroundColor: theme.bgSunken }, disabled ? styles.dim : null, IOS && pressed ? styles.pressed : null]}
    >
      <Icon name={icon} size={22} color={theme.text} weight="semibold" />
    </Pressable>
  )
}

/**
 * One set, entered by hand: drag the ruler or tap the number to type the weight, and the barbell
 * loads itself; step the reps, Save Set. Nothing changes outside this card until Save Set. The
 * weight is shown in the person's unit and handed back in kg.
 */
export function SetEditor({
  title,
  set,
  equipment = 'barbell',
  units,
  onSave,
  onDelete,
}: {
  /** The set being edited, for the screen reader: "Bench Press, Set 2". */
  title: string
  set: WorkoutSet
  /** What the lift is done with: a loaded barbell, one dumbbell, a pin stack, or the body (no drawing). */
  equipment?: Equipment
  units: Units
  onSave: (set: WorkoutSet) => void
  onDelete: () => void
}) {
  const theme = useTheme()
  const scale = WEIGHT_SCALE[units]
  const [width, setWidth] = useState(0)
  // Kept exactly as typed or stored; the ruler rests on its nearest step (see weightFromRuler).
  const [weight, setWeight] = useState(() => Math.min(scale.max, toDisplayWeight(set.weightKg, units)))
  const [reps, setReps] = useState(() => Math.min(REPS_MAX, Math.max(REPS_MIN, Math.round(set.reps))))

  const load = platesPerSide(weight, scale.bar, scale.plates)
  const shown = `${weight.toLocaleString()} ${scale.unit}`
  const loaded =
    weight === 0
      ? 'Bodyweight, no added weight'
      : equipment === 'dumbbell'
        ? 'Per dumbbell'
        : equipment === 'machine'
          ? 'On the stack'
          : equipment === 'bodyweight'
            ? 'Added weight'
            : load.belowBar
        ? `Lighter than the ${scale.bar.toLocaleString()} ${scale.unit} bar`
        : load.plates.length === 0
          ? 'The empty bar'
          : `Each side: ${load.plates.map((p) => p.toLocaleString()).join(', ')}`

  const stepWeight = (by: number) => setWeight((w) => Math.min(scale.max, Math.max(0, snapWeight(w + by, scale.step))))
  const stepReps = (by: number) => {
    const next = Math.min(REPS_MAX, Math.max(REPS_MIN, reps + by))
    if (next === reps) return
    haptics.selection()
    setReps(next)
  }

  return (
    <View style={styles.editor} onLayout={(e) => setWidth(Math.floor(e.nativeEvent.layout.width))}>
      {equipment === 'bodyweight' ? null : width === 0 ? (
        <View style={{ height: BAR_H }} />
      ) : equipment === 'dumbbell' ? (
        <Dumbbell width={width} kg={fromDisplayWeight(weight, units)} />
      ) : equipment === 'machine' ? (
        <Stack width={width} weight={weight} unit={scale.unit} />
      ) : (
        <Barbell width={width} load={load} scale={scale} />
      )}

      <View style={styles.readout}>
        {/* Tap the number to type an exact weight: it is kept as typed, and the ruler moves to its nearest step. */}
        <EditableValue value={weight} unit={scale.unit} min={0} max={scale.max} onCommit={setWeight} format={(v) => v.toLocaleString()} />
        <Text variant="footnote" tone="secondary" tabular>
          {loaded}
        </Text>
      </View>

      {/* One adjustable element for the screen reader; the finger drags the ruler inside it. */}
      <View
        style={styles.ruler}
        accessible
        accessibilityRole="adjustable"
        accessibilityLabel={`Weight, ${title}`}
        accessibilityValue={{ text: weight === 0 ? 'Bodyweight' : shown }}
        accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
        onAccessibilityAction={(e) => stepWeight(e.nativeEvent.actionName === 'increment' ? scale.step : -scale.step)}
      >
        {width > 0 ? (
          <RulerPicker
            min={0}
            max={scale.max}
            step={scale.step}
            value={snapWeight(weight, scale.step)}
            onChange={(v) => setWeight((w) => weightFromRuler(w, v, scale.step))}
            width={width}
          />
        ) : null}
      </View>

      <View style={styles.reps}>
        <StepButton icon="minus" label="One Rep Fewer" disabled={reps <= REPS_MIN} onPress={() => stepReps(-1)} />
        <View
          style={styles.repsValue}
          accessible
          accessibilityRole="adjustable"
          accessibilityLabel={`Reps, ${title}`}
          accessibilityValue={{ min: REPS_MIN, max: REPS_MAX, now: reps, text: `${reps.toLocaleString()} ${reps === 1 ? 'rep' : 'reps'}` }}
          accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
          onAccessibilityAction={(e) => stepReps(e.nativeEvent.actionName === 'increment' ? 1 : -1)}
        >
          <Metric value={reps.toLocaleString()} unit={reps === 1 ? 'rep' : 'reps'} size="hero" />
        </View>
        <StepButton icon="plus" label="One Rep More" disabled={reps >= REPS_MAX} onPress={() => stepReps(1)} />
      </View>

      <View style={styles.actions}>
        <View style={styles.save}>
          <Button title="Save Set" block onPress={() => onSave({ reps, weightKg: fromDisplayWeight(weight, units) })} />
        </View>
        <Pressable
          onPress={onDelete}
          accessibilityRole="button"
          accessibilityLabel={`Delete ${title}`}
          android_ripple={{ color: theme.border as string, borderless: true, radius: STEP_BUTTON / 2 }}
          style={({ pressed }) => [styles.step, IOS && pressed ? styles.pressed : null]}
        >
          <Icon name="trash" size={22} color={theme.textMuted} />
        </Pressable>
      </View>
    </View>
  )
}

const styles = StyleSheet.create({
  editor: { gap: 10, paddingTop: 4 },
  readout: { alignItems: 'center', gap: 2 },
  ruler: { height: RULER_H, overflow: 'hidden' },
  reps: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 20 },
  repsValue: { minWidth: 120, alignItems: 'center' },
  step: { width: STEP_BUTTON, height: STEP_BUTTON, borderRadius: STEP_BUTTON / 2, alignItems: 'center', justifyContent: 'center' },
  dim: { opacity: 0.38 },
  pressed: { opacity: 0.5 },
  actions: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 4 },
  save: { flex: 1 },
})
