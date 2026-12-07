import { useState } from 'react'
import { StyleSheet, View } from 'react-native'
import { healthScore } from '@nutai/totals'
import type { TodayState } from '../../hooks/useToday'
import { useTheme } from '../../theme/ThemeProvider'
import { ListRow, ListSection } from '../../ui/List'
import { Text } from '../../ui/Text'

/** Meal Score for the day (off unless switched on in Profile): one row; tap it for the rules behind the score. */
export function HealthScoreCard({ state }: { state: TodayState }) {
  const theme = useTheme()
  const [open, setOpen] = useState(false)
  // The goal type keeps calorie-dense food from costing points on a gain goal.
  const hs = healthScore(state.totals, undefined, state.goal?.goalType)
  return (
    <ListSection inset={false} style={styles.flush}>
      <ListRow
        title="Meal Score"
        icon="health"
        iconColor={theme.nutrition}
        accessory="none"
        {...(hs
          ? {
              value: `${hs.score} / 10`,
              onPress: () => setOpen((v) => !v),
              accessibilityHint: open ? 'Hides the reasons' : 'Shows the rules behind the score',
            }
          : { subtitle: 'Log a few foods to see the day’s score. It is arithmetic over what you logged, and you can read every rule.' })}
      >
        {hs && open ? (
          <View style={styles.reasons}>
            {hs.reasons.map((r) => (
              <Text key={r} variant="footnote" tone="secondary">
                {r}
              </Text>
            ))}
            <Text variant="caption1" tone="tertiary">
              Fixed, published rules over the day’s totals, never an AI number.
              {state.totals.microCoverage < 1 ? ' Some foods lack fiber, sugar or sodium data, so treat it as approximate.' : ''}
            </Text>
          </View>
        ) : null}
      </ListRow>
    </ListSection>
  )
}

const styles = StyleSheet.create({
  flush: { marginTop: 0 },
  reasons: { marginTop: 8, gap: 4 },
})
