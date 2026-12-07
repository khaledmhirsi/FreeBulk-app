import { Pressable, StyleSheet, View, type ColorValue } from 'react-native'
import Svg, { Circle, Path } from 'react-native-svg'
import type { Band, BandTier } from '@nutai/confidence'
import { rangeFor } from '@nutai/confidence'
import { useTheme } from '../theme/ThemeProvider'
import { MIN_TAP_TARGET } from '../theme/tokens'
import { Text } from '../ui/Text'

/**
 * The confidence chip.
 *
 * SPEC-ui.md §0.2 rule 1: a number the app is unsure about must LOOK unsure,
 * everywhere it appears. This is the product's whole reason to exist, and it is
 * exactly what the incumbent's result screen is confirmed never to show — "no
 * confidence score, error range, or uncertainty indicator of any kind", converged
 * across four independent sources.
 *
 * Two deliberate choices:
 *
 *   COLOUR is violet, never amber or red. Low confidence is an invitation to
 *   check, not a scold. Red belongs to safety warnings only.
 *
 *   The GLYPH carries the tier independently of colour, so confidence survives
 *   protanopia, deuteranopia, tritanopia and a greyscale screenshot. Colour alone
 *   would fail the accessibility bar in §8.5.
 */
export function ConfidenceChip({
  value,
  band,
  unit = 'kcal',
  onPress,
}: {
  value: number
  band: Band
  unit?: string
  /** Where a tap goes: the meal's chip opens How Accurate Is This?. */
  onPress?: () => void
}) {
  const theme = useTheme()
  const { low, high } = rangeFor(value, band)

  // A band this tight is not worth qualifying — saying "estimate" about a printed
  // label reads as false modesty and trains people to ignore the signal.
  if (band.tier === 'none') return null

  // The range is always on screen, so a band that narrows is seen to narrow.
  const label = `${Math.round(low)}–${Math.round(high)} ${unit}`

  return (
    <Pressable
      accessibilityRole={onPress ? 'button' : 'text'}
      accessibilityLabel={`Estimated ${Math.round(value)} ${unit}, likely between ${Math.round(low)} and ${Math.round(high)}.`}
      {...(onPress ? { accessibilityHint: 'Shows how accurate the estimates are' } : {})}
      onPress={onPress}
      disabled={!onPress}
      hitSlop={(MIN_TAP_TARGET - 28) / 2}
      style={({ pressed }) => [styles.chip, { backgroundColor: theme.uncertainBg, opacity: pressed ? 0.7 : 1 }]}
    >
      <TierPie tier={band.tier} color={theme.uncertain} />
      <Text variant="footnote" weight="600" color={theme.uncertain}>
        {label}
      </Text>
    </Pressable>
  )
}

/** How much of the pie is filled: fuller is surer. */
const TIER_FILL: Record<BandTier, number> = { none: 1, tight: 0.75, moderate: 0.5, wide: 0.25, very_wide: 0 }

/** The tier as a drawn pie in a ring, so it is the same shape and weight on every phone (a typed character is not). */
function TierPie({ tier, color }: { tier: BandTier; color: ColorValue }) {
  const fill = TIER_FILL[tier]
  const angle = fill * 2 * Math.PI
  return (
    <Svg width={12} height={12} viewBox="0 0 12 12" accessible={false}>
      <Circle cx={6} cy={6} r={5} stroke={color} strokeWidth={1.5} fill={fill === 1 ? color : 'none'} />
      {fill > 0 && fill < 1 ? (
        // A wedge from 12 o'clock, clockwise.
        <Path d={`M6 6V1A5 5 0 ${fill > 0.5 ? 1 : 0} 1 ${6 + 5 * Math.sin(angle)} ${6 - 5 * Math.cos(angle)}Z`} fill={color} />
      ) : null}
    </Svg>
  )
}

/** The reasons list, revealed when the chip is tapped. Never hidden behind a modal. */
export function ConfidenceReasons({ band }: { band: Band }) {
  if (band.reasons.length === 0) return null
  return (
    <View style={{ marginTop: 8, gap: 4 }}>
      {band.reasons.map((r) => (
        <Text key={r} variant="footnote" tone="secondary">
          {r}
        </Text>
      ))}
    </View>
  )
}

const styles = StyleSheet.create({
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    alignSelf: 'flex-start',
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 999,
    minHeight: 28,
  },
})
