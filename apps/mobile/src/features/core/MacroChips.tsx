import { StyleSheet, View } from 'react-native'
import { useTheme } from '../../theme/ThemeProvider'
import { space } from '../../theme/tokens'
import { Icon, type IconName } from '../../ui/Icon'
import { Text } from '../../ui/Text'
import { useLargeText } from '../../ui/useLargeText'

const CIRCLE = 32
const fmt = (n: number) => Math.round(n).toLocaleString()

/**
 * Carbs and fat as chunky pills on their soft colours, side by side. Protein and calories are not
 * repeated: MealHeader above shows both. The number is small, so it stays in the text colour; the
 * macro colour is the filled circle.
 */
export function MacroChips({ carbsG, fatG }: { carbsG: number; fatG: number }) {
  const theme = useTheme()
  const large = useLargeText()
  const chips: Array<{ label: string; value: string; spoken: string; icon: IconName; color: string; soft: string }> = [
    { label: 'Carbs', value: `${fmt(carbsG)} g`, spoken: `Carbs ${fmt(carbsG)} grams`, icon: 'carbs', color: theme.carbs, soft: theme.carbsSoft },
    { label: 'Fat', value: `${fmt(fatG)} g`, spoken: `Fat ${fmt(fatG)} grams`, icon: 'fat', color: theme.fat, soft: theme.fatSoft },
  ]
  return (
    <View style={styles.grid}>
      {chips.map((c) => (
        <View
          key={c.label}
          accessible
          accessibilityLabel={c.spoken}
          style={[styles.chip, large ? styles.chipLarge : null, { backgroundColor: c.soft }]}
        >
          <View style={[styles.circle, { backgroundColor: c.color }]}>
            <Icon name={c.icon} size={16} color={theme.onTint} weight="semibold" />
          </View>
          <View style={styles.text}>
            <Text variant="headline" weight="700" rounded tabular>
              {c.value}
            </Text>
            <Text variant="caption1" tone="secondary">
              {c.label}
            </Text>
          </View>
        </View>
      ))}
    </View>
  )
}

const styles = StyleSheet.create({
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  // Two per row: each grows from 40 percent, so two fit with the gap and a third wraps.
  chip: {
    flexGrow: 1,
    flexBasis: '40%',
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    paddingVertical: space.sm,
    paddingHorizontal: space.md,
    borderRadius: 999,
    borderCurve: 'continuous',
  },
  // Large text: one per row, so the number never clips.
  chipLarge: { flexBasis: '100%', borderRadius: 24 },
  circle: { width: CIRCLE, height: CIRCLE, borderRadius: CIRCLE / 2, alignItems: 'center', justifyContent: 'center' },
  text: { flexShrink: 1 },
})
