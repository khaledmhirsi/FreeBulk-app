import { useFocusEffect } from 'expo-router'
import { useCallback, useRef } from 'react'
import { type ColorValue, Platform, Pressable, StyleSheet, View } from 'react-native'
import { lastSevenDays, stripTakesPress } from '../../data/log-day-core'
import { useTheme } from '../../theme/ThemeProvider'
import { space } from '../../theme/tokens'
import { Icon } from '../../ui/Icon'
import { Text } from '../../ui/Text'

const IOS = Platform.OS === 'ios'

export const WEEKDAY = ['S', 'M', 'T', 'W', 'T', 'F', 'S']

/** Local noon of a YYYY-MM-DD, for weekday and day-of-month labels. */
export function noonOf(date: string): Date {
  const [y, m, d] = date.split('-').map(Number)
  return new Date(y!, m! - 1, d!, 12)
}

/**
 * The last seven days as a row of dates. The selection is `useSelectedDay`, shared by every screen that shows the strip.
 * `marked` draws a dot under those dates (the Workouts tab marks the days with a workout), `restDays` a
 * small moon; the mark's place is kept on every tab, so the strip is the same height with or without marks.
 */
export function WeekStrip({
  today: todayDate,
  offset,
  onSelect,
  marked,
  markedLabel,
  markColor,
  restDays,
}: {
  today: string
  offset: number
  onSelect: (o: number) => void
  marked?: ReadonlySet<string>
  /** What a mark means, for a screen reader: "workout logged". */
  markedLabel?: string
  /** The dot's colour; `theme.activity` when absent. */
  markColor?: ColorValue
  /** Past days with no workout: a neutral moon, never a miss. */
  restDays?: ReadonlySet<string>
}) {
  const theme = useTheme()
  // The leftmost day sits where a closing screen's Close button was: see stripTakesPress.
  const focusedAt = useRef(0)
  useFocusEffect(
    useCallback(() => {
      focusedAt.current = Date.now()
    }, []),
  )
  return (
    <View style={styles.strip} accessibilityRole="tablist">
      {lastSevenDays(todayDate).map((day, i) => {
        const off = i - 6
        const d = noonOf(day)
        const selected = off === offset
        const today = off === 0
        const mark = marked?.has(day) ?? false
        const rest = !mark && (restDays?.has(day) ?? false)
        const label = d.toLocaleDateString([], { weekday: 'long', month: 'long', day: 'numeric' })
        return (
          <Pressable
            key={off}
            onPress={() => {
              if (stripTakesPress(focusedAt.current, Date.now())) onSelect(off)
            }}
            accessibilityRole="tab"
            accessibilityLabel={mark && markedLabel ? `${label}, ${markedLabel}` : rest ? `${label}, rest day` : label}
            accessibilityState={{ selected }}
            style={({ pressed }) => [styles.dayCol, pressed ? styles.pressed : null]}
            hitSlop={4}
          >
            {/* Seven fixed columns: the strip caps its own scaling (the full date is in the label). */}
            <Text variant="caption2" weight="600" tone="secondary" maxFontSizeMultiplier={1.3}>
              {WEEKDAY[d.getDay()]}
            </Text>
            {/* Remounted when selection changes: on Android a circle that gains its colour after first render is drawn square. */}
            {/* iOS follows Calendar (today tinted, another day in the text colour); Android follows the
                Material 3 date picker (selected always filled with primary, today ringed). */}
            <View
              key={selected ? 'on' : today ? 'today' : 'off'}
              style={[
                styles.dayCircle,
                { backgroundColor: selected ? (today || !IOS ? theme.tint : theme.text) : 'transparent' },
                !IOS && today && !selected ? { borderWidth: 1.5, borderColor: theme.tint } : null,
              ]}
            >
              <Text
                variant="callout"
                weight={selected || today ? '700' : '500'}
                rounded
                maxFontSizeMultiplier={1.3}
                color={selected ? (today || !IOS ? theme.onTint : theme.bg) : today ? theme.tint : theme.text}
              >
                {d.getDate()}
              </Text>
            </View>
            {/* Remounted when the mark changes, as the circle is: on Android a dot that gains its colour after first render is drawn square. */}
            <View style={styles.markSlot}>
              {rest ? (
                <Icon name="moon" size={9} color={theme.neutral} />
              ) : (
                <View key={mark ? 'marked' : 'plain'} style={[styles.dot, { backgroundColor: mark ? (markColor ?? theme.activity) : 'transparent' }]} />
              )}
            </View>
          </Pressable>
        )
      })}
    </View>
  )
}

const styles = StyleSheet.create({
  // No padding or margin of its own: the bar that holds it (DayHeader) spaces it, once.
  strip: { flexDirection: 'row', justifyContent: 'space-between' },
  dayCol: { flex: 1, alignItems: 'center', gap: space.xs, minHeight: 56 },
  // 10 pt on every tab, so the strip keeps one height with a dot, a moon or nothing.
  markSlot: { height: 10, alignItems: 'center', justifyContent: 'center' },
  dot: { width: 5, height: 5, borderRadius: 2.5 },
  dayCircle: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pressed: { opacity: 0.4 },
})
