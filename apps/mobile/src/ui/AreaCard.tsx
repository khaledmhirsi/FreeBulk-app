import { Platform, Pressable, StyleSheet, View, type AccessibilityActionEvent } from 'react-native'
import Animated, { useAnimatedStyle, useSharedValue, withSpring } from 'react-native-reanimated'
import { areaColor, areaSoft, onArea, type Area } from '../theme/area'
import { useMotionScale, useTheme } from '../theme/ThemeProvider'
import { layout, MIN_TAP_TARGET, space } from '../theme/tokens'
import { CARD_RADIUS } from './Card'
import { haptics } from './haptics'
import { Icon, type IconName } from './Icon'
import { Text } from './Text'
import { useLargeText } from './useLargeText'

const IOS = Platform.OS === 'ios'
const CIRCLE = 40
const BAR = 8
const PILL = 36
const PRESS_SPRING = { mass: 1, damping: 18, stiffness: 320 } as const

export interface AreaCardAction {
  title: string
  icon?: IconName
  onPress: () => void
  accessibilityLabel: string
  /** True when `onPress` plays its own haptic, so the tap is felt once. */
  silent?: boolean
}

export interface AreaCardProps {
  area: Area
  icon: IconName
  value: string
  label: string
  /** 0..1; the bar is hidden when undefined. */
  progress?: number
  action?: AreaCardAction
  onPress: () => void
  accessibilityLabel: string
}

/**
 * One area of the day on its soft colour: a filled circle with the area symbol, the value, its
 * label, and an optional progress bar and quick action. Presentational: the screen passes the data.
 */
export function AreaCard({ area, icon, value, label, progress, action, onPress, accessibilityLabel }: AreaCardProps) {
  const theme = useTheme()
  const large = useLargeText()
  const motionScale = useMotionScale()
  const color = areaColor(theme, area)
  const scale = useSharedValue(1)
  const pressStyle = useAnimatedStyle(() => ({ transform: [{ scale: scale.value }] }))
  const squeeze = (to: number) => {
    if (motionScale !== 0) scale.value = withSpring(to, PRESS_SPRING)
  }
  const press = () => {
    haptics.lightTap()
    onPress()
  }
  const runAction = () => {
    if (!action?.silent) haptics.lightTap()
    action?.onPress()
  }

  // A text-sized pill on the card surface: an area colour would fail contrast behind small text.
  const actionPill = action ? (
    <Pressable
      onPress={runAction}
      accessibilityRole="button"
      accessibilityLabel={action.accessibilityLabel}
      hitSlop={(MIN_TAP_TARGET - PILL) / 2}
      android_ripple={{ color: theme.border as string, foreground: true }}
      style={({ pressed }) => [styles.pill, { backgroundColor: theme.bgElevated }, large && styles.pillLarge, IOS && pressed ? styles.pressed : null]}
    >
      {action.icon ? <Icon name={action.icon} size={15} color={color} weight="bold" scaleWithText /> : null}
      <Text variant="subheadline" weight="600" {...(large ? {} : { numberOfLines: 1 })}>
        {action.title}
      </Text>
    </Pressable>
  ) : null

  return (
    <Animated.View style={pressStyle}>
      <Pressable
        onPress={press}
        onPressIn={() => squeeze(0.97)}
        onPressOut={() => squeeze(1)}
        accessibilityRole="button"
        accessibilityLabel={accessibilityLabel}
        // VoiceOver reads the card as one element, so the inner action is offered as a custom action.
        {...(action
          ? {
              accessibilityActions: [{ name: 'activate' }, { name: 'action', label: action.accessibilityLabel }],
              onAccessibilityAction: (e: AccessibilityActionEvent) => (e.nativeEvent.actionName === 'action' ? runAction() : press()),
            }
          : {})}
        android_ripple={{ color: theme.border as string, foreground: true }}
        // Under Reduce Motion the card fades instead of shrinking.
        style={({ pressed }) => [styles.card, { backgroundColor: areaSoft(theme, area) }, IOS && pressed && motionScale === 0 ? styles.pressed : null]}
      >
        <View style={styles.top}>
          <View style={[styles.circle, { backgroundColor: color }]}>
            <Icon name={icon} size={20} color={onArea(theme, area)} weight="semibold" />
          </View>
          {large ? null : actionPill}
        </View>
        <View>
          <Text
            variant="title2"
            weight="800"
            rounded
            tabular
            {...(large ? {} : { numberOfLines: 1, adjustsFontSizeToFit: true, minimumFontScale: 0.6 })}
          >
            {value}
          </Text>
          <Text variant="caption1" tone="secondary" {...(large ? {} : { numberOfLines: 1 })}>
            {label}
          </Text>
        </View>
        {progress != null ? (
          <View style={[styles.track, { backgroundColor: theme.track }]}>
            <View style={[styles.fill, { backgroundColor: color, width: `${Math.round(Math.min(1, Math.max(0, progress)) * 100)}%` }]} />
          </View>
        ) : null}
        {large ? actionPill : null}
      </Pressable>
    </Animated.View>
  )
}

const styles = StyleSheet.create({
  card: {
    gap: space.md,
    padding: layout.cardPadding,
    borderRadius: CARD_RADIUS,
    borderCurve: 'continuous',
    overflow: 'hidden',
  },
  top: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: space.sm },
  circle: { width: CIRCLE, height: CIRCLE, borderRadius: CIRCLE / 2, alignItems: 'center', justifyContent: 'center' },
  track: { height: BAR, borderRadius: BAR / 2, overflow: 'hidden' },
  fill: { height: BAR, borderRadius: BAR / 2 },
  pill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    minHeight: PILL,
    paddingHorizontal: 14,
    borderRadius: PILL / 2,
    borderCurve: 'continuous',
    overflow: 'hidden',
    flexShrink: 1,
  },
  pillLarge: { alignSelf: 'flex-start', paddingVertical: space.sm },
  pressed: { opacity: 0.7 },
})
