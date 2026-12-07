import type { ReactNode } from 'react'
import { Platform, Pressable, StyleSheet, View, type ColorValue, type StyleProp, type ViewStyle } from 'react-native'
import { areaColor, areaSoft, type Area } from '../theme/area'
import { useTheme } from '../theme/ThemeProvider'
import { layout } from '../theme/tokens'
import { Icon, type IconName } from './Icon'
import { Text } from './Text'
import { metricSize } from './typography'
import { useLargeText } from './useLargeText'

const IOS = Platform.OS === 'ios'
export const CARD_RADIUS = IOS ? 26 : 24

/**
 * The Apple Health highlight card: category symbol and title in the category
 * tint, a timestamp, a chevron, and the metric underneath. On Android the same
 * content sits in a Material 3 card on the dynamic surface colour.
 * With `area`, the card sits on the area's soft colour, the symbol in a filled
 * area-colour circle and the title in the text colour (small text never takes an area colour).
 */
export function HighlightCard({
  icon,
  title,
  tint,
  area,
  meta,
  onMetaPress,
  onPress,
  accessibilityLabel,
  accessibilityHint,
  children,
  style,
}: {
  icon: IconName
  title: string
  /** Symbol and title colour; ignored with `area`. */
  tint?: ColorValue
  area?: Area
  /** Trailing header text — a timestamp or "Today". */
  meta?: string
  /** Makes `meta` a link. Only for a card with no `onPress` of its own. */
  onMetaPress?: () => void
  onPress?: () => void
  accessibilityLabel?: string
  accessibilityHint?: string
  children?: ReactNode
  style?: StyleProp<ViewStyle>
}) {
  const theme = useTheme()
  // At accessibility sizes the title wraps instead of truncating, and the
  // timestamp moves to its own line.
  const large = useLargeText()
  const header = (
    <View style={[styles.header, large && styles.headerLarge]}>
      {area ? (
        <View style={[styles.circle, { backgroundColor: areaColor(theme, area) }]}>
          <Icon name={icon} size={15} color={theme.onTint} weight="semibold" />
        </View>
      ) : (
        <Icon name={icon} size={IOS ? 16 : 20} color={tint ?? theme.tint} weight="semibold" scaleWithText />
      )}
      <Text
        variant={IOS ? 'subheadline' : 'headline'}
        weight={IOS ? '600' : '500'}
        color={area ? theme.text : (tint ?? theme.tint)}
        style={large ? styles.titleLarge : area ? styles.titleArea : styles.title}
        {...(large ? {} : { numberOfLines: 1 })}
      >
        {title}
      </Text>
      {meta ? (
        <Text
          variant="footnote"
          tone={onMetaPress ? 'tint' : 'secondary'}
          style={large ? styles.metaLarge : styles.meta}
          {...(large ? {} : { numberOfLines: 1 })}
          {...(onMetaPress ? { onPress: onMetaPress, accessibilityRole: 'link' as const } : {})}
        >
          {meta}
        </Text>
      ) : null}
      {onPress && IOS ? <Icon name="chevron" size={12} color={theme.textFaint} weight="bold" /> : null}
    </View>
  )
  const body = (
    <>
      {header}
      {children ? <View style={styles.body}>{children}</View> : null}
    </>
  )
  const surface = [styles.card, { backgroundColor: area ? areaSoft(theme, area) : theme.bgElevated }, style]
  if (!onPress) {
    return (
      <View style={surface} accessible={!!accessibilityLabel} {...(accessibilityLabel ? { accessibilityLabel } : {})}>
        {body}
      </View>
    )
  }
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? title}
      {...(accessibilityHint ? { accessibilityHint } : {})}
      android_ripple={{ color: theme.border as string, foreground: true }}
      style={({ pressed }) => [surface, IOS && pressed ? { opacity: 0.7 } : null]}
    >
      {body}
    </Pressable>
  )
}

/** Big number + small unit on one baseline — the Health metric treatment. */
export function Metric({
  value,
  unit,
  prefix,
  size = 'large',
  color,
}: {
  value: string
  unit?: string
  /** Leading qualifier, e.g. "at least". */
  prefix?: string
  size?: keyof typeof metricSize
  color?: ColorValue
}) {
  const theme = useTheme()
  return (
    <View style={styles.metric}>
      {prefix ? (
        <Text variant="subheadline" tone="secondary" style={{ marginRight: 4 }}>
          {prefix}
        </Text>
      ) : null}
      <Text
        rounded
        tabular
        weight={IOS ? '700' : '500'}
        color={color ?? theme.text}
        maxFontSizeMultiplier={1.6}
        style={{ fontSize: metricSize[size], lineHeight: Math.round(metricSize[size] * 1.15) }}
      >
        {value}
      </Text>
      {unit ? (
        <Text variant="subheadline" weight="600" tone="secondary" rounded style={{ marginLeft: 3 }}>
          {unit}
        </Text>
      ) : null}
    </View>
  )
}

const styles = StyleSheet.create({
  card: {
    borderRadius: CARD_RADIUS,
    borderCurve: 'continuous',
    padding: layout.cardPadding,
    overflow: 'hidden',
  },
  header: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  circle: { width: 26, height: 26, borderRadius: 13, alignItems: 'center', justifyContent: 'center', marginRight: 2 },
  headerLarge: { flexWrap: 'wrap' },
  // Titles are short and fixed: the title keeps its width and a long trailing label is the one that shortens.
  title: { flexGrow: 1, flexShrink: 0 },
  // An area card's title is a workout's own name, of any length: it shares the row with the meta.
  titleArea: { flexGrow: 1, flexShrink: 1 },
  meta: { flexShrink: 1 },
  titleLarge: { flexShrink: 1 },
  metaLarge: { flexBasis: '100%' },
  body: { marginTop: 10 },
  metric: { flexDirection: 'row', alignItems: 'baseline', flexWrap: 'wrap' },
})
