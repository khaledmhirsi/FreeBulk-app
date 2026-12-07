import { StyleSheet, View } from 'react-native'
import { useTheme } from '../theme/ThemeProvider'
import { space } from '../theme/tokens'
import { Icon } from './Icon'
import { Text } from './Text'

export interface StreakBadgeProps {
  days: number
}

/** The protein streak: a training-orange flame and the day count, or a quiet invitation at 0. */
export function StreakBadge({ days }: StreakBadgeProps) {
  const theme = useTheme()
  const on = days > 0
  return (
    <View
      style={styles.row}
      accessible
      accessibilityLabel={on ? `${days}-day streak` : 'No streak yet. Start a new streak'}
    >
      <Icon name="flame" size={on ? 26 : 20} color={on ? theme.activity : theme.textFaint} weight="semibold" scaleWithText />
      {on ? (
        <Text variant="title2" weight="800" rounded tabular>
          {days}
        </Text>
      ) : (
        <Text variant="subheadline" tone="secondary">
          Start a new streak
        </Text>
      )}
    </View>
  )
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: space.xs },
})
