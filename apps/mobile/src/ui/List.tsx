import { Children, Fragment, isValidElement, type ReactNode } from 'react'
import {
  Platform,
  Pressable,
  StyleSheet,
  View,
  type ColorValue,
  type StyleProp,
  type ViewStyle,
} from 'react-native'
import { useTheme } from '../theme/ThemeProvider'
import { MIN_TAP_TARGET } from '../theme/tokens'
import { Icon, type IconName } from './Icon'
import { Text } from './Text'

/**
 * Grouped lists.
 *
 * iOS: the inset-grouped table — white rows on systemGroupedBackground, 16 pt
 * side inset, hairline separators inset to the text, chevrons in tertiary
 * label, system highlight on press. Android: Material 3 Expressive grouped list
 * — rows in a rounded surface container separated by 2 dp gaps, ripple on press.
 *
 * Used where rows must sit inside an RN scroll view with other content (charts,
 * cards, onboarding). Pure settings screens use `Form`, which is SwiftUI on iOS.
 */

const IOS = Platform.OS === 'ios'

export const LIST_INSET = 16
const ICON_TILE = 30
const ROW_GAP = 12
const ROW_RADIUS = IOS ? 26 : 24 // = CARD_RADIUS: a list and a card stacked share one corner
const ANDROID_INNER_RADIUS = 4

export function ListSection({
  title,
  footer,
  children,
  style,
  inset = true,
}: {
  title?: string
  footer?: ReactNode
  children: ReactNode
  style?: StyleProp<ViewStyle>
  /** Horizontal inset from the screen edge. Off when the parent already pads. */
  inset?: boolean
}) {
  const theme = useTheme()
  const rows = Children.toArray(children).filter(isValidElement)
  return (
    <View style={[{ marginTop: IOS ? 20 : 16, marginHorizontal: inset ? LIST_INSET : 0 }, style]}>
      {title ? (
        <Text
          variant={IOS ? 'headline' : 'subheadline'}
          tone={IOS ? 'secondary' : 'tint'}
          weight={IOS ? '600' : '500'}
          accessibilityRole="header"
          style={styles.header}
        >
          {title}
        </Text>
      ) : null}
      {IOS ? (
        <View style={[styles.iosGroup, { backgroundColor: theme.bgElevated }]}>
          {rows.map((row, i) => (
            <Fragment key={row.key ?? i}>
              {i > 0 ? <ListSeparatorContext inset={separatorInset(rows[i - 1])} /> : null}
              {row}
            </Fragment>
          ))}
        </View>
      ) : (
        <View style={styles.androidGroup}>
          {rows.map((row, i) => (
            <View
              key={row.key ?? i}
              style={[
                styles.androidItem,
                {
                  backgroundColor: theme.bgElevated,
                  borderTopLeftRadius: i === 0 ? ROW_RADIUS : ANDROID_INNER_RADIUS,
                  borderTopRightRadius: i === 0 ? ROW_RADIUS : ANDROID_INNER_RADIUS,
                  borderBottomLeftRadius: i === rows.length - 1 ? ROW_RADIUS : ANDROID_INNER_RADIUS,
                  borderBottomRightRadius: i === rows.length - 1 ? ROW_RADIUS : ANDROID_INNER_RADIUS,
                },
              ]}
            >
              {row}
            </View>
          ))}
        </View>
      )}
      {footer ? (
        typeof footer === 'string' ? (
          <Text variant="footnote" tone="secondary" style={styles.footer}>
            {footer}
          </Text>
        ) : (
          <View style={styles.footer}>{footer}</View>
        )
      ) : null}
    </View>
  )
}

/** iOS insets the separator under a row to where that row's text starts. */
function separatorInset(row: unknown): number {
  const props = (row as { props?: { icon?: unknown } } | undefined)?.props
  return props?.icon ? LIST_INSET + ICON_TILE + ROW_GAP : LIST_INSET
}

/** Hairline between rows, inset to where row text starts (iOS only). */
function ListSeparatorContext({ inset }: { inset: number }) {
  const theme = useTheme()
  return (
    <View
      style={{
        height: StyleSheet.hairlineWidth,
        backgroundColor: theme.border,
        marginLeft: inset,
      }}
    />
  )
}

export type RowAccessory = 'chevron' | 'check' | 'none' | ReactNode

export interface ListRowProps {
  title: string
  subtitle?: string
  /** Trailing secondary text, e.g. the current value. */
  value?: string
  icon?: IconName
  /** Category tint for the icon tile. */
  iconColor?: ColorValue
  accessory?: RowAccessory
  onPress?: () => void
  onLongPress?: () => void
  destructive?: boolean
  /** Renders the title in the tint colour (iOS action rows like "Export Data"). */
  action?: boolean
  disabled?: boolean
  accessibilityLabel?: string
  accessibilityHint?: string
  accessibilityRole?: 'button' | 'link' | 'radio' | 'switch' | 'none'
  selected?: boolean
  /** Extra content under the title row (chips, notes). */
  children?: ReactNode
  testID?: string
}

export function ListRow({
  title,
  subtitle,
  value,
  icon,
  iconColor,
  accessory,
  onPress,
  onLongPress,
  destructive,
  action,
  disabled,
  accessibilityLabel,
  accessibilityHint,
  accessibilityRole,
  selected,
  children,
  testID,
}: ListRowProps) {
  const theme = useTheme()
  const resolvedAccessory: RowAccessory = accessory ?? (onPress && !action && !destructive ? 'chevron' : 'none')
  const titleColor = destructive ? theme.safety : action ? theme.tint : theme.text

  const body = (
    <View style={[styles.row, icon && IOS ? styles.rowWithIcon : null, disabled && { opacity: 0.4 }]}>
      {icon ? (
        IOS ? (
          <View style={[styles.iconTile, { backgroundColor: iconColor ?? theme.tint }]}>
            <Icon name={icon} size={17} color={theme.onTint} weight="semibold" />
          </View>
        ) : (
          <View style={styles.androidIcon}>
            <Icon name={icon} size={24} color={iconColor ?? theme.textMuted} />
          </View>
        )
      ) : null}
      <View style={styles.rowText}>
        <Text variant={IOS ? 'body' : 'body'} color={titleColor}>
          {title}
        </Text>
        {subtitle ? (
          <Text variant={IOS ? 'footnote' : 'subheadline'} tone="secondary" style={{ marginTop: IOS ? 2 : 0 }}>
            {subtitle}
          </Text>
        ) : null}
        {children}
      </View>
      {value ? (
        <Text variant="body" tone="secondary" style={styles.value} numberOfLines={2}>
          {value}
        </Text>
      ) : null}
      {resolvedAccessory === 'chevron' ? (
        IOS ? (
          <Icon name="chevron" size={13} color={theme.textFaint} weight="semibold" style={{ marginLeft: 6 }} />
        ) : null
      ) : resolvedAccessory === 'check' ? (
        <Icon name="check" size={IOS ? 17 : 22} color={theme.tint} weight="semibold" style={{ marginLeft: 8 }} />
      ) : resolvedAccessory === 'none' ? null : (
        <View style={{ marginLeft: 8 }}>{resolvedAccessory}</View>
      )}
    </View>
  )

  if (!onPress && !onLongPress) {
    return (
      <View
        testID={testID}
        accessible={!!accessibilityLabel}
        {...(accessibilityLabel ? { accessibilityLabel } : {})}
      >
        {body}
      </View>
    )
  }

  return (
    <Pressable
      testID={testID}
      onPress={onPress}
      onLongPress={onLongPress}
      disabled={disabled}
      accessibilityRole={accessibilityRole ?? 'button'}
      accessibilityLabel={accessibilityLabel ?? (value ? `${title}, ${value}` : title)}
      {...(accessibilityHint ? { accessibilityHint } : {})}
      accessibilityState={{ disabled: !!disabled, ...(selected != null ? { selected } : {}) }}
      android_ripple={{ color: theme.border as string }}
      style={({ pressed }) => (IOS && pressed ? { backgroundColor: theme.bgSunken } : null)}
    >
      {body}
    </Pressable>
  )
}

/** A full-bleed custom row inside a section (keeps the section's padding rules). */
export function ListItem({ children, style }: { children: ReactNode; style?: StyleProp<ViewStyle> }) {
  return <View style={[styles.custom, style]}>{children}</View>
}

const styles = StyleSheet.create({
  header: {
    marginHorizontal: IOS ? LIST_INSET : 16,
    marginBottom: IOS ? 10 : 8,
  },
  footer: {
    marginHorizontal: IOS ? LIST_INSET : 16,
    marginTop: IOS ? 7 : 8,
  },
  iosGroup: {
    borderRadius: ROW_RADIUS,
    overflow: 'hidden',
    borderCurve: 'continuous',
  },
  androidGroup: { gap: 2 },
  androidItem: { overflow: 'hidden' },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: IOS ? 52 : 56,
    paddingHorizontal: LIST_INSET,
    paddingVertical: IOS ? 11 : 12,
    gap: IOS ? ROW_GAP : 16,
  },
  rowWithIcon: { minHeight: 58, paddingVertical: 13 },
  rowText: { flex: 1, justifyContent: 'center' },
  value: { flexShrink: 1, textAlign: 'right', maxWidth: '55%' },
  iconTile: {
    width: ICON_TILE,
    height: ICON_TILE,
    borderRadius: 7,
    borderCurve: 'continuous',
    alignItems: 'center',
    justifyContent: 'center',
  },
  androidIcon: { width: 24, alignItems: 'center' },
  custom: {
    paddingHorizontal: LIST_INSET,
    paddingVertical: IOS ? 11 : 12,
    minHeight: MIN_TAP_TARGET,
    justifyContent: 'center',
  },
})
