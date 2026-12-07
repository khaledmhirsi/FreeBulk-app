import WheelPicker from '@quidone/react-native-wheel-picker'
import * as Haptics from 'expo-haptics'
import { useMemo } from 'react'
import { StyleSheet, View } from 'react-native'
import { useTheme } from '../../theme/ThemeProvider'
import { birthDateFrom, daysInMonth } from './birth-date-core'

export interface BirthDatePickerProps {
  date: Date
  onDateChange: (date: Date) => void
  minDate: Date
  maxDate: Date
}

const MONTHS = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
]
const ITEM_HEIGHT = 44
// The wheel foreshortens its outer rows: five rows of 44 draw about 164 tall.
const HEIGHT = 180
const MONTH_ITEMS = MONTHS.map((label, i) => ({ value: i + 1, label }))

const range = (from: number, to: number) =>
  Array.from({ length: to - from + 1 }, (_, i) => ({ value: from + i, label: String(from + i) }))

/** Android: three in-app wheels (day, month, year) sharing one selection pill, controlled by `date`. */
export function BirthDatePicker({ date, onDateChange, minDate, maxDate }: BirthDatePickerProps) {
  const theme = useTheme()
  const day = date.getDate()
  const month = date.getMonth() + 1
  const year = date.getFullYear()
  const minYear = minDate.getFullYear()
  const maxYear = maxDate.getFullYear()

  const dayItems = useMemo(() => range(1, daysInMonth(year, month)), [year, month])
  const yearItems = useMemo(() => range(minYear, maxYear), [minYear, maxYear])

  const change = (next: Partial<{ day: number; month: number; year: number }>) =>
    onDateChange(birthDateFrom({ day, month, year, ...next }, minDate, maxDate))

  const itemTextStyle = useMemo(
    () => ({ color: theme.text, fontSize: 22, fontWeight: '500' as const, fontVariant: ['tabular-nums' as const] }),
    [theme.text],
  )

  // Each wheel sits in an adjustable view so TalkBack can step it with volume or swipe.
  const wheel = (
    label: string,
    value: number,
    valueText: string,
    items: { value: number; label: string }[],
    key: 'day' | 'month' | 'year',
    flex: number,
  ) => {
    const step = (by: number) => {
      const next = Math.min(items[items.length - 1].value, Math.max(items[0].value, value + by))
      if (next !== value) change({ [key]: next })
    }
    return (
      <View
        style={{ flex }}
        accessible
        accessibilityRole="adjustable"
        accessibilityLabel={label}
        accessibilityValue={{ text: valueText }}
        accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
        onAccessibilityAction={(e) => step(e.nativeEvent.actionName === 'increment' ? 1 : -1)}
      >
        <WheelPicker
          data={items}
          value={value}
          onValueChanged={({ item }) => item.value !== value && change({ [key]: item.value })}
          // One tick per row passed, like the weight ruler.
          onValueChanging={() => void Haptics.selectionAsync()}
          itemHeight={ITEM_HEIGHT}
          visibleItemCount={5}
          itemTextStyle={itemTextStyle}
          // The pill behind all three wheels is the selection mark; no band per wheel.
          renderOverlay={null}
          enableScrollByTapOnItem
        />
      </View>
    )
  }

  return (
    <View style={styles.container}>
      <View pointerEvents="none" style={[styles.pill, { backgroundColor: theme.tintContainer }]} />
      {wheel('Day', day, String(day), dayItems, 'day', 1)}
      {wheel('Month', month, MONTHS[month - 1], MONTH_ITEMS, 'month', 2)}
      {wheel('Year', year, String(year), yearItems, 'year', 1.3)}
    </View>
  )
}

const styles = StyleSheet.create({
  container: {
    height: HEIGHT,
    width: '100%',
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 12,
  },
  pill: {
    position: 'absolute',
    left: 12,
    right: 12,
    top: (HEIGHT - ITEM_HEIGHT) / 2,
    height: ITEM_HEIGHT,
    borderRadius: 14,
  },
})
