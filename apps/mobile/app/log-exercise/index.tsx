import { router, type Href } from 'expo-router'
import { StyleSheet, View } from 'react-native'
import { layout } from '../../src/theme/tokens'
import { HighlightCard } from '../../src/ui/Card'
import type { IconName } from '../../src/ui/Icon'
import { ScrollScreen } from '../../src/ui/ScrollScreen'
import { SheetActions } from '../../src/ui/SheetActions'
import { Text } from '../../src/ui/Text'
import { useCloseModal } from '../../src/ui/useCloseModal'
import { useLargeText } from '../../src/ui/useLargeText'

/** Each tile opens the step the old list row opened. */
const TILES: { title: string; subtitle: string; icon: IconName; href: Href }[] = [
  { title: 'Run', subtitle: 'Running, jogging, sprinting', icon: 'run', href: { pathname: '/log-exercise/intensity', params: { exercise: 'run' } } },
  { title: 'Weights', subtitle: 'Machines, free weights', icon: 'dumbbell', href: { pathname: '/log-exercise/intensity', params: { exercise: 'weights' } } },
  { title: 'Describe', subtitle: 'Write your workout in a sentence', icon: 'sparkles', href: '/log-exercise/describe' },
  { title: 'Manual', subtitle: 'Enter exactly how many calories you burned', icon: 'flame', href: '/log-exercise/manual' },
]

/**
 * Log exercise: four tiles, each opening its own step.
 *
 * Run and Weight lifting are DETERMINISTIC: MET x body weight x minutes, the
 * same three intensity anchors the incumbent shows, no model anywhere.
 * Describe is the one model-owned path and says so on screen. Manual is the
 * user's own number, recorded verbatim.
 *
 * Everything lands in exercise_entries with provenance 'manual' (typed here,
 * as opposed to imported from Apple Health) so the HealthKit reader can never
 * double-count a workout that was also typed in.
 */
export default function LogExerciseMenu() {
  const close = useCloseModal()
  // At accessibility sizes the tiles stack in one column so their text can wrap.
  const large = useLargeText()
  const rows = large ? TILES.map((t) => [t]) : [TILES.slice(0, 2), TILES.slice(2)]
  return (
    <>
      <SheetActions cancel={{ label: 'Close', onPress: close }} />
      <ScrollScreen contentContainerStyle={styles.content}>
        {rows.map((row) => (
          <View key={row[0]!.title} style={styles.row}>
            {row.map((t) => (
              <HighlightCard
                key={t.title}
                icon={t.icon}
                title={t.title}
                area="training"
                onPress={() => router.push(t.href)}
                accessibilityLabel={`${t.title}. ${t.subtitle}`}
                style={styles.tile}
              >
                <Text variant="subheadline" tone="secondary">
                  {t.subtitle}
                </Text>
              </HighlightCard>
            ))}
          </View>
        ))}
        <Text variant="footnote" tone="secondary" style={styles.note}>
          Run and weights use MET × your body weight × minutes. No model is involved. Describe is estimated by the AI provider you
          connected, and is labelled as an estimate. Manual is recorded exactly as you enter it.
        </Text>
      </ScrollScreen>
    </>
  )
}

const styles = StyleSheet.create({
  content: { paddingHorizontal: layout.screen, paddingTop: layout.top, gap: layout.cardGap },
  row: { flexDirection: 'row', gap: layout.cardGap },
  tile: { flex: 1, minHeight: 132 },
  note: { paddingHorizontal: 4 },
})
