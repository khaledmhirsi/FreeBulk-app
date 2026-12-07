import { useState } from 'react'
import { type DimensionValue, StyleSheet, View } from 'react-native'
import { useTheme } from '../../theme/ThemeProvider'
import { Button } from '../../ui/Button'
import { CARD_RADIUS } from '../../ui/Card'
import { Text } from '../../ui/Text'
import { SUMMARY_MIN_HEIGHT } from './DaySummary'
import { MealsSection } from './MealsSection'

function Bar({ width, height }: { width: DimensionValue; height: number }) {
  const theme = useTheme()
  return <View style={{ width, height, borderRadius: height / 2, backgroundColor: theme.bgSunken }} />
}

/**
 * Food before its first read lands: the summary card at its fixed height with grey bars where its
 * lines go, then the meals card with its four empty slots. Same places as the loaded page, so
 * nothing moves when it lands. No numbers, no shimmer.
 */
export function FoodSkeleton() {
  const theme = useTheme()
  return (
    <>
      <View style={[styles.card, { backgroundColor: theme.bgElevated }]} accessible accessibilityLabel="Loading your day">
        <Bar width="35%" height={14} />
        <Bar width="55%" height={34} />
        <Bar width="100%" height={8} />
        <Bar width="60%" height={14} />
        <Bar width="100%" height={4} />
        <View style={styles.bottom}>
          <Bar width="100%" height={4} />
        </View>
      </View>
      <MealsSection meals={[]} isToday={false} />
    </>
  )
}

/**
 * A read that failed, in the summary's place: what happened, that nothing is lost, and a way to try
 * again that shows it is working. `day` is the word for the day on screen: "today" or "Monday".
 */
export function FoodError({ day, onRetry }: { day: string; onRetry: () => Promise<unknown> }) {
  const theme = useTheme()
  const [trying, setTrying] = useState(false)
  const retry = () => {
    setTrying(true)
    void onRetry().finally(() => setTrying(false))
  }
  return (
    <View style={[styles.card, { backgroundColor: theme.bgElevated }]}>
      <Text variant="headline" accessibilityRole="header">{`Couldn’t load ${day}`}</Text>
      <Text variant="subheadline" tone="secondary">
        Your log is safe on this phone.
      </Text>
      <View style={styles.bottom}>
        <Button title={trying ? 'Trying Again' : 'Try Again'} variant="secondary" disabled={trying} onPress={retry} />
      </View>
    </View>
  )
}

const styles = StyleSheet.create({
  // DaySummary's card: same height, padding and gap.
  card: { minHeight: SUMMARY_MIN_HEIGHT, borderRadius: CARD_RADIUS, borderCurve: 'continuous', padding: 16, gap: 12 },
  bottom: { marginTop: 'auto', alignItems: 'flex-start' },
})
