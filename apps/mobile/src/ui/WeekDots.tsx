import { StyleSheet, View } from 'react-native'
import { areaColor, type Area } from '../theme/area'
import { useTheme } from '../theme/ThemeProvider'
import { space } from '../theme/tokens'
import { Icon } from './Icon'
import { Text } from './Text'

const DOT = 28
const RING = 2
const RING_GAP = 2
const SLOT = DOT + 2 * (RING + RING_GAP)
const LETTERS = ['M', 'T', 'W', 'T', 'F', 'S', 'S'] as const

export interface WeekDotsProps {
  /** Monday to Sunday. */
  solid: boolean[]
  /** 0 = Monday; any other number (e.g. -1) rings no day. */
  todayIndex: number
  area: Area
}

/** This week, Monday first: a filled dot with a check for each solid day, today ringed. */
export function WeekDots({ solid, todayIndex, area }: WeekDotsProps) {
  const theme = useTheme()
  const color = areaColor(theme, area)
  const count = LETTERS.filter((_, i) => solid[i]).length
  return (
    <View style={styles.row} accessible accessibilityLabel={`${count} of 7 days solid this week`}>
      {LETTERS.map((letter, i) => {
        const today = i === todayIndex
        return (
          <View key={i} style={styles.day}>
            <View style={[styles.slot, today && { borderColor: color }]}>
              <View style={[styles.dot, { backgroundColor: solid[i] ? color : theme.track }]}>
                {solid[i] ? <Icon name="check" size={14} color={theme.onTint} weight="bold" /> : null}
              </View>
            </View>
            <Text variant="caption1" tone={today ? 'primary' : 'secondary'} weight={today ? '700' : undefined}>
              {letter}
            </Text>
          </View>
        )
      })}
    </View>
  )
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', justifyContent: 'space-between' },
  day: { flex: 1, alignItems: 'center', gap: space.xs },
  slot: {
    width: SLOT,
    height: SLOT,
    borderRadius: SLOT / 2,
    borderWidth: RING,
    borderColor: 'transparent',
    alignItems: 'center',
    justifyContent: 'center',
  },
  dot: { width: DOT, height: DOT, borderRadius: DOT / 2, alignItems: 'center', justifyContent: 'center' },
})
