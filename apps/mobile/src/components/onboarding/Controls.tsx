import * as Haptics from 'expo-haptics'
import { Picker } from '@react-native-picker/picker'
import Svg, { Path } from 'react-native-svg'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  TextInput,
  View,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
} from 'react-native'
import { useTheme } from '../../theme/ThemeProvider'
import { Icon } from '../../ui/Icon'
import { Segmented as SystemSegmented } from '../../ui/Segmented'
import { Text } from '../../ui/Text'
import { roundedFamily } from '../../ui/typography'

/**
 * The value controls the onboarding flow needs: a unit toggle, a horizontal
 * ruler with an editable read-out, and the vertical wheels.
 *
 * Choice cards live in OptionScreen; this file is only the pickers.
 */

// ---------------------------------------------------------------------------

/**
 * Unit toggle. The system segmented control on both platforms (SwiftUI on iOS,
 * Material segmented buttons on Android), at a fixed comfortable width.
 */
export function Segmented<T extends string>({
  options,
  value,
  onChange,
}: {
  options: ReadonlyArray<{ value: T; label: string }>
  value: T
  onChange: (v: T) => void
}) {
  return <SystemSegmented options={options} value={value} onChange={onChange} style={styles.segmented} />
}

// ---------------------------------------------------------------------------

/**
 * Pixels per WHOLE unit (1 lb or 1 kg), not per step.
 *
 * These are deliberately decoupled. Drawing one tick per 0.1 step across a
 * 60-500 lb range is 4,401 ticks; the first version of this component mounted a
 * nested View for each, i.e. ~8,800 native views on one screen, which is enough
 * to stall the entire app for seconds. Ticks are now drawn once per unit, and
 * 0.1 precision comes from the scroll offset rather than from tick count.
 */
const PX_PER_UNIT = 12
/** Every tenth tick is major (56 tall), the rest minor (28). */
const ticks = (units: number, major: boolean): string => {
  let d = ''
  for (let i = 0; i <= units; i++) if ((i % 10 === 0) === major) d += `M${i * PX_PER_UNIT + 0.75} 0v${major ? 56 : 28}`
  return d
}

/**
 * Horizontal ruler picker, used for both weight screens.
 *
 * The scroll position IS the value — there is no separate thumb to drift out of
 * sync with the number above it.
 *
 * THE THING THAT MAKES THIS FEEL RESPONSIVE, and which is easy to get wrong:
 * `contentOffset` is NOT passed as a controlled prop. Doing that creates a fight —
 * every scroll frame updates state, the re-render reasserts the old offset, and
 * the gesture stutters or refuses to start. The initial position is set once
 * imperatively, and afterwards the scroll view owns its own offset. State flows
 * out of the gesture, never back into it.
 *
 * The one exception is a genuinely EXTERNAL change, such as typing a number or
 * switching units. `lastEmitted` distinguishes "this value came from my own
 * scroll" (ignore) from "something else set this" (scroll to it).
 */
export function RulerPicker({
  min,
  max,
  step,
  value,
  onChange,
  width,
}: {
  min: number
  max: number
  step: number
  value: number
  onChange: (v: number) => void
  width: number
}) {
  const theme = useTheme()
  const scrollRef = useRef<ScrollView>(null)
  const lastEmitted = useRef<number | null>(null)
  const lastHaptic = useRef(Math.round(value))
  const didInit = useRef(false)

  const units = max - min
  const contentWidth = units * PX_PER_UNIT
  const sidePad = width / 2

  const offsetFor = useCallback((v: number) => (v - min) * PX_PER_UNIT, [min])

  const onLayout = useCallback(() => {
    if (didInit.current) return
    didInit.current = true
    scrollRef.current?.scrollTo({ x: offsetFor(value), animated: false })
  }, [offsetFor, value])

  // External changes only — typing a value, or a unit switch that rescales.
  useEffect(() => {
    if (!didInit.current) return
    if (lastEmitted.current != null && Math.abs(lastEmitted.current - value) < step / 2) return
    scrollRef.current?.scrollTo({ x: offsetFor(value), animated: false })
  }, [value, offsetFor, step])

  const onScroll = useCallback(
    (e: NativeSyntheticEvent<NativeScrollEvent>) => {
      const x = e.nativeEvent.contentOffset.x
      const raw = min + x / PX_PER_UNIT
      const snapped = Math.round(raw / step) * step
      const next = Math.min(max, Math.max(min, Number(snapped.toFixed(2))))
      if (lastEmitted.current != null && Math.abs(lastEmitted.current - next) < step / 2) return
      lastEmitted.current = next
      onChange(next)
      const whole = Math.round(next)
      if (whole !== lastHaptic.current) {
        lastHaptic.current = whole
        void Haptics.selectionAsync()
      }
    },
    [max, min, onChange, step],
  )

  // System label colour, so the ticks follow light and dark mode.
  const tickColor = theme.text

  // The ruler artwork depends only on range and colour, never on the value. Held
  // in a memo so a scroll frame reconciles one cached element instead of
  // rebuilding the SVG tree 60 times a second.
  const ruler = useMemo(
    () => (
      <Svg width={contentWidth} height={76}>
        {/* One path per tick size: tiled patterns drift against each other on Android (doubled ticks). */}
        <Path d={ticks(units, false)} stroke={tickColor} strokeWidth={1.5} opacity={0.3} />
        <Path d={ticks(units, true)} stroke={tickColor} strokeWidth={1.5} opacity={0.75} />
      </Svg>
    ),
    [contentWidth, tickColor, units],
  )

  return (
    <View style={{ height: 150 }} onLayout={onLayout}>
      <ScrollView
        ref={scrollRef}
        horizontal
        showsHorizontalScrollIndicator={false}
        decelerationRate="normal"
        onScroll={onScroll}
        // One frame. The default (0) fires only at gesture start and end, which
        // is its own way of making a ruler feel dead while you drag it.
        scrollEventThrottle={16}
        contentContainerStyle={{ paddingHorizontal: sidePad }}
        style={{ height: 110 }}
        accessibilityLabel="Weight ruler. Drag sideways, or tap the number above to type it."
      >
        {/*
          The whole ruler is ONE native view: two tiled SVG patterns — a minor
          tick every unit and a major tick every ten — instead of a View per
          tick, regardless of range.
        */}
        {ruler}
      </ScrollView>

      {/* The fixed read-out line, in the system tint. The value is whatever sits under it. */}
      <View pointerEvents="none" style={[styles.rulerCursor, { left: sidePad - 1.5 }]}>
        <View style={{ width: 3, height: 76, backgroundColor: theme.tint, borderRadius: 1.5 }} />
      </View>
    </View>
  )
}

const oneDecimal = (v: number) => v.toFixed(1)

/**
 * The big read-out above a picker, tappable to type an exact value.
 *
 * Scrolling to 187.3 lbs on a ruler is genuinely tedious when you already know
 * the number off a scale. Tapping the value swaps in a numeric field; committing
 * clamps to range and scrolls the ruler to match, so the two never disagree.
 */
export function EditableValue({
  value,
  unit,
  min,
  max,
  onCommit,
  label,
  format = oneDecimal,
}: {
  value: number
  unit: string
  min: number
  max: number
  onCommit: (v: number) => void
  label?: string
  /** How the value is written, on screen and as the text the field opens with. One decimal by default. */
  format?: (v: number) => string
}) {
  const theme = useTheme()
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState('')

  const commit = () => {
    const parsed = Number.parseFloat(draft.replace(',', '.'))
    if (Number.isFinite(parsed)) {
      // Clamp rather than reject. Someone typing 900 lbs has made a typo, and
      // silently discarding their input teaches them the field is broken.
      onCommit(Math.min(max, Math.max(min, parsed)))
    }
    setEditing(false)
  }

  return (
    <View style={{ alignItems: 'center' }}>
      {label ? (
        <Text variant="headline" tone="secondary">
          {label}
        </Text>
      ) : null}

      {editing ? (
        <View style={styles.editRow}>
          <TextInput
            autoFocus
            selectTextOnFocus
            keyboardType="decimal-pad"
            returnKeyType="done"
            value={draft}
            onChangeText={(t) => {
              setDraft(t)
              // Keep the answer current while typing, so Continue or Back mid-edit never uses the old number.
              const v = Number.parseFloat(t.replace(',', '.'))
              if (v >= min && v <= max) onCommit(v)
            }}
            onSubmitEditing={commit}
            onBlur={commit}
            accessibilityLabel={`${label ?? 'Value'} in ${unit}`}
            style={[
              styles.readout,
              styles.editInput,
              roundedFamily ? { fontFamily: roundedFamily } : null,
              { color: theme.text, borderBottomColor: theme.tint },
            ]}
          />
          <Text style={[styles.readout, styles.unit]} rounded tone="secondary">
            {unit}
          </Text>
        </View>
      ) : (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`${format(value)} ${unit}`}
          accessibilityHint="Double-tap to type an exact value."
          hitSlop={12}
          onPress={() => {
            void Haptics.selectionAsync()
            setDraft(format(value))
            setEditing(true)
          }}
          style={({ pressed }) => [styles.editRow, pressed ? styles.pressed : null]}
        >
          <Text style={styles.readout} rounded tabular maxFontSizeMultiplier={1.4}>
            {format(value)}
          </Text>
          <Text style={[styles.readout, styles.unit]} rounded tone="secondary" maxFontSizeMultiplier={1.4}>
            {unit}
          </Text>
          <Icon name="pencil" size={17} color={theme.tint} style={{ marginLeft: 8 }} />
        </Pressable>
      )}
    </View>
  )
}

// ---------------------------------------------------------------------------

const ROW_HEIGHT = 46

/**
 * Vertical wheel picker: the native UIPickerView on iOS. Android has no wheel
 * pattern, so there it is an outlined numeric field with the unit as a suffix
 * and -/+ step buttons. Same props either way.
 */
export function Wheel({
  items,
  value,
  onChange,
  width,
  label,
}: {
  items: ReadonlyArray<{ value: number; label: string }>
  value: number
  onChange: (v: number) => void
  width: number
  label: string
}) {
  const theme = useTheme()

  if (Platform.OS === 'ios') {
    return (
      <Picker
        selectedValue={value}
        onValueChange={(v) => {
          if (v !== value) {
            void Haptics.selectionAsync()
            onChange(v as number)
          }
        }}
        accessibilityLabel={label}
        style={{ width, height: ROW_HEIGHT * 5 }}
        itemStyle={{ fontSize: 22, color: theme.text }}
      >
        {items.map((item) => (
          <Picker.Item key={item.value} label={item.label} value={item.value} />
        ))}
      </Picker>
    )
  }

  return <StepperField items={items} value={value} onChange={onChange} label={label} />
}

/** Android number entry: outlined field, unit suffix, 48 dp -/+ buttons. Values outside `items` snap to the nearest one. */
function StepperField({
  items,
  value,
  onChange,
  label,
}: {
  items: ReadonlyArray<{ value: number; label: string }>
  value: number
  onChange: (v: number) => void
  label: string
}) {
  const theme = useTheme()
  const [draft, setDraft] = useState<string | null>(null)
  const [focused, setFocused] = useState(false)
  const unit = items[0]?.label.replace(/^-?[\d.]+\s*/, '') ?? ''
  const index = items.findIndex((i) => i.value === value)

  const pick = (v: number) => {
    let best = items[0]
    for (const i of items) if (Math.abs(i.value - v) < Math.abs((best?.value ?? v) - v)) best = i
    if (best && best.value !== value) {
      void Haptics.selectionAsync()
      onChange(best.value)
    }
  }
  const step = (d: -1 | 1) => {
    const next = items[(index < 0 ? 0 : index) + d]
    if (next) pick(next.value)
  }
  const commit = () => {
    const n = Number(draft)
    if (draft !== null && draft.trim() !== '' && Number.isFinite(n)) pick(n)
    setDraft(null)
  }

  const stepButton = (d: -1 | 1) => {
    const disabled = !items[(index < 0 ? 0 : index) + d]
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${d < 0 ? 'Decrease' : 'Increase'} ${label}`}
        accessibilityState={{ disabled }}
        disabled={disabled}
        onPress={() => step(d)}
        android_ripple={{ color: theme.border as string, borderless: true, radius: 24 }}
        style={[styles.stepButton, disabled ? { opacity: 0.38 } : null]}
      >
        <Icon name={d < 0 ? 'minus' : 'plus'} size={24} color={theme.text} />
      </Pressable>
    )
  }

  return (
    <View style={styles.stepperRow}>
      {stepButton(-1)}
      <View style={[styles.outlined, { borderColor: focused ? theme.tint : theme.border, borderWidth: focused ? 2 : 1 }]}>
        <TextInput
          value={draft ?? String(value)}
          onChangeText={setDraft}
          onFocus={() => {
            setFocused(true)
            setDraft(String(value))
          }}
          onBlur={() => {
            setFocused(false)
            commit()
          }}
          onSubmitEditing={commit}
          keyboardType="number-pad"
          returnKeyType="done"
          selectTextOnFocus
          maxLength={4}
          accessibilityLabel={label}
          style={[styles.stepperInput, { color: theme.text }]}
        />
        <Text tone="secondary" style={styles.stepperUnit}>
          {unit}
        </Text>
      </View>
      {stepButton(1)}
    </View>
  )
}

/** Container for a row of wheels. On Android it stacks the number fields instead. */
export function WheelHighlight({ children }: { children: React.ReactNode }) {
  if (Platform.OS !== 'ios') return <View style={styles.stepperStack}>{children}</View>
  return (
    <View style={{ height: ROW_HEIGHT * 5, justifyContent: 'center' }}>
      <View style={{ flexDirection: 'row', justifyContent: 'center' }}>{children}</View>
    </View>
  )
}

const styles = StyleSheet.create({
  segmented: { width: 260, alignSelf: 'center' },
  editRow: { flexDirection: 'row', alignItems: 'center', marginTop: 4 },
  pressed: { opacity: 0.6 },
  readout: { fontSize: 48, lineHeight: 56, fontWeight: '700' },
  unit: { marginLeft: 6, fontWeight: '600' },
  editInput: {
    minWidth: 130,
    textAlign: 'right',
    borderBottomWidth: 2,
    paddingBottom: 2,
  },
  rulerCursor: { position: 'absolute', top: 0, alignItems: 'center' },
  stepperStack: { gap: 16, alignItems: 'center' },
  stepperRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  stepButton: { width: 48, height: 48, alignItems: 'center', justifyContent: 'center' },
  outlined: { flexDirection: 'row', alignItems: 'center', minWidth: 140, height: 56, borderRadius: 4, paddingHorizontal: 16 },
  stepperInput: { flex: 1, fontSize: 22, textAlign: 'right', paddingVertical: 0 },
  stepperUnit: { fontSize: 17, marginLeft: 6 },
})
