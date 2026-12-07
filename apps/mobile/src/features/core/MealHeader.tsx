import { Image } from 'expo-image'
import { useState } from 'react'
import { StyleSheet, View } from 'react-native'
import { areaColor, areaSoft } from '../../theme/area'
import { useTheme } from '../../theme/ThemeProvider'
import { space } from '../../theme/tokens'
import { Metric } from '../../ui/Card'
import { Icon } from '../../ui/Icon'
import { Text } from '../../ui/Text'
import { useLargeText } from '../../ui/useLargeText'

const fmt = (n: number) => Math.round(n).toLocaleString()

/**
 * The top of a scanned or logged meal: the photo (or a soft food panel when there is none),
 * the name, protein large in its own colour, and calories under it.
 * `compact` gives the photo less height, for a screen that puts an editor on the first view.
 */
export function MealHeader({
  photoUri,
  title,
  proteinG,
  kcal,
  compact = false,
}: {
  photoUri: string | null
  title: string
  proteinG: number
  kcal: number
  compact?: boolean
}) {
  const theme = useTheme()
  const large = useLargeText()
  // A photo that has since been removed (or never finished writing) falls back to the panel.
  const [failed, setFailed] = useState<string | null>(null)
  const photo = photoUri && photoUri !== failed ? photoUri : null

  return (
    <View style={styles.root}>
      {photo ? (
        <Image
          source={{ uri: photo }}
          onError={() => setFailed(photo)}
          style={[styles.photo, compact && styles.compact]}
          contentFit="cover"
          accessibilityIgnoresInvertColors
          accessibilityLabel="Your photo of this meal"
        />
      ) : (
        <View
          style={[styles.photo, styles.panel, compact && styles.compact, { backgroundColor: areaSoft(theme, 'food') }]}
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
        >
          <Icon name="food" size={44} color={areaColor(theme, 'food')} weight="semibold" />
        </View>
      )}
      <Text variant="title2" weight="700" accessibilityRole="header" {...(large ? {} : { numberOfLines: 2 })}>
        {title}
      </Text>
      {/* Large, so the protein colour reads (3:1 for large text); the units stay in text colours. */}
      <View accessible accessibilityLabel={`${fmt(proteinG)} grams protein, ${fmt(kcal)} kilocalories`}>
        <Metric value={fmt(proteinG)} unit="g protein" size="hero" color={theme.protein} />
        <Text variant="subheadline" tone="secondary" tabular>
          {`${fmt(kcal)} kcal`}
        </Text>
      </View>
    </View>
  )
}

const styles = StyleSheet.create({
  root: { gap: space.sm },
  photo: { alignSelf: 'stretch', height: 200, borderRadius: 16, borderCurve: 'continuous', marginBottom: space.xs },
  compact: { height: 120 },
  // No photo: a shorter decorative panel.
  panel: { height: 120, alignItems: 'center', justifyContent: 'center' },
})
