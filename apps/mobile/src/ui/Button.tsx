import { Button as SUIButton, Host, HStack, Image, Text as SUIText } from '@expo/ui/swift-ui'
import {
  accessibilityLabel as a11yLabel,
  buttonStyle,
  contentShape,
  controlSize,
  disabled as disabledModifier,
  font,
  frame,
  foregroundStyle,
  shapes,
  tint as tintModifier,
} from '@expo/ui/swift-ui/modifiers'
import type { StyleProp, ViewStyle } from 'react-native'
import { useTheme } from '../theme/ThemeProvider'
import { IOS_PRE_GLASS, MIN_TAP_TARGET } from '../theme/tokens'
import { symbolFor, type ControlIconName } from './Icon'

export type ButtonVariant = 'primary' | 'secondary' | 'plain' | 'destructive'

export interface ButtonProps {
  title: string
  onPress: () => void
  variant?: ButtonVariant
  disabled?: boolean
  icon?: ControlIconName
  /** Stretch to the container width (docked primary actions). */
  block?: boolean
  /** `small` for buttons inside list rows; `large` for docked actions. */
  size?: 'small' | 'regular' | 'large'
  /** Spoken instead of the title when the title alone is ambiguous: "Log Oats" for a row's "Log". */
  accessibilityLabel?: string
  /** Fill colour of a primary button (an area colour); label colour of the others. Destructive stays red. */
  tint?: string
  /** Label colour on a primary `tint` fill, from onArea, so the label reaches 4.5:1. */
  labelColor?: string
  style?: StyleProp<ViewStyle>
}

// The glass styles draw nothing before iOS 26 (SwiftUI falls back to bare text), so older systems get the bordered ones.
const STYLE = {
  primary: IOS_PRE_GLASS ? 'borderedProminent' : 'glassProminent',
  secondary: IOS_PRE_GLASS ? 'bordered' : 'glass',
  plain: 'borderless',
  destructive: IOS_PRE_GLASS ? 'bordered' : 'glass',
} as const

/**
 * iOS: a SwiftUI `Button`. On iOS 26 `primary` is the Liquid Glass prominent
 * capsule and `secondary` the clear glass one; older systems get the bordered
 * equivalents. Label, sizing and Dynamic Type are SwiftUI's own.
 */
export function Button({ title, onPress, variant = 'primary', disabled, icon, block, size, accessibilityLabel, tint, labelColor, style }: ButtonProps) {
  const theme = useTheme()
  const controlSz = size ?? (block ? 'large' : 'regular')
  // SwiftUI's small control is about 28 pt tall. A small text button gets the full tap height with
  // nothing drawn around it; a small bordered one grows to it (the border adds about 4 pt a side).
  const smallTap =
    controlSz === 'small'
      ? [frame({ minHeight: variant === 'plain' ? MIN_TAP_TARGET : MIN_TAP_TARGET - 8 }), contentShape(shapes.rectangle())]
      : []
  const label = (
    // A disabled button keeps the system's dimmed label.
    <HStack
      spacing={6}
      modifiers={[
        ...(block ? [frame({ maxWidth: 10000 })] : []),
        ...smallTap,
        ...(labelColor && variant === 'primary' && !disabled ? [foregroundStyle(labelColor)] : []),
      ]}
    >
      {icon ? <Image systemName={symbolFor(icon).ios} /> : null}
      <SUIText modifiers={[font({ textStyle: controlSz === 'small' ? 'subheadline' : 'headline', weight: 'semibold' })]}>
        {title}
      </SUIText>
    </HStack>
  )
  return (
    <Host
      matchContents={block ? { vertical: true } : true}
      colorScheme={theme.isDark ? 'dark' : 'light'}
      style={[block ? { alignSelf: 'stretch' } : null, style]}
    >
      <SUIButton
        onPress={onPress}
        role={variant === 'destructive' ? 'destructive' : 'default'}
        modifiers={[
          buttonStyle(STYLE[variant]),
          controlSize(controlSz),
          ...(variant === 'destructive' ? [tintModifier(theme.safety)] : tint ? [tintModifier(tint)] : []),
          disabledModifier(!!disabled),
          ...(accessibilityLabel ? [a11yLabel(accessibilityLabel)] : []),
        ]}
      >
        {label}
      </SUIButton>
    </Host>
  )
}
