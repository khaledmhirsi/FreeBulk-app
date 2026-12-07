import { router } from 'expo-router'
import { StyleSheet, View } from 'react-native'
import { SEEDED_BASELINES, accuracyDisclosure, type DisclosureRow } from '@nutai/confidence'
import { useTheme } from '../src/theme/ThemeProvider'
import { ListRow, ListSection } from '../src/ui/List'
import { Notice } from '../src/ui/Notice'
import { ScrollScreen } from '../src/ui/ScrollScreen'
import { SheetActions } from '../src/ui/SheetActions'
import { Text } from '../src/ui/Text'

/**
 * "How accurate is this?"
 *
 * Every row states its typical error, whether that number was MEASURED by our
 * own harness or comes FROM STUDIES, and where it came from. "From studies" is
 * information, not a fault, so it is never styled as an error.
 */
export default function Accuracy() {
  const d = accuracyDisclosure(SEEDED_BASELINES)
  return (
    <>
      <SheetActions confirm={{ label: 'Done', onPress: () => router.back() }} />
      <ScrollScreen>
        <View style={styles.intro}>
          {!d.fullyMeasured ? (
            <Notice tone="uncertain" icon="science">
              These ranges come from published studies. FreeBulk hasn't measured its own yet.
            </Notice>
          ) : null}
          <Text variant="subheadline" tone="secondary" style={{ marginTop: 12 }}>
            Every estimate shows a range. These are the typical errors behind those ranges, mostly about how the amount
            was worked out, because portion size is where nearly all the error lives.
          </Text>
          <Text variant="subheadline" tone="secondary" style={{ marginTop: 8 }}>
            A range narrows when you set the weight, choose the food, or answer the oil question. For fried, sauced,
            mixed and poured items the upper side is a third longer, because photos hide fat and independent testing
            found photo estimates run about a third low. That figure is from that testing, not measured by FreeBulk.
          </Text>
        </View>

        <ListSection title="By Portion Method">
          {d.byPortionMethod.map((r) => (
            <DisclosureItem key={r.key} row={r} />
          ))}
        </ListSection>

        <ListSection title="By Food Type" footer={d.externalReference}>
          {d.byFoodType.map((r) => (
            <DisclosureItem key={r.key} row={r} />
          ))}
        </ListSection>
      </ScrollScreen>
    </>
  )
}

function DisclosureItem({ row }: { row: DisclosureRow }) {
  const theme = useTheme()
  const pct = row.halfPct === 0 ? 'Exact' : `±${Math.round(row.halfPct * 100)}%`
  return (
    <ListRow
      title={row.label}
      subtitle={row.source}
      accessibilityLabel={`${row.label}: ${row.halfPct === 0 ? 'exact' : `plus or minus ${Math.round(row.halfPct * 100)} percent`}, ${row.measured ? 'measured' : 'from studies'}. ${row.source}`}
      accessory={
        <View style={styles.right}>
          <Text variant="body" rounded tabular weight="600">
            {pct}
          </Text>
          <Text variant="caption2" weight="600" color={row.measured ? theme.affirm : theme.uncertain}>
            {row.measured ? 'MEASURED' : 'FROM STUDIES'}
          </Text>
        </View>
      }
    />
  )
}

const styles = StyleSheet.create({
  intro: { paddingHorizontal: 16, paddingTop: 8 },
  right: { alignItems: 'flex-end', gap: 2, marginLeft: 8 },
})
