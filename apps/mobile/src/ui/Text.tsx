import { Platform, Text as RNText, type ColorValue, type TextProps as RNTextProps, type TextStyle } from 'react-native'
import { useTheme } from '../theme/ThemeProvider'
import { roundedFamily, typeScale, type TextVariant } from './typography'

export type TextTone = 'primary' | 'secondary' | 'tertiary' | 'tint' | 'onTint' | 'uncertain' | 'safety'

export interface TextProps extends RNTextProps {
  variant?: TextVariant
  tone?: TextTone
  /** Overrides `tone`. */
  color?: ColorValue
  weight?: TextStyle['fontWeight']
  /** SF Pro Rounded on iOS — for metric numerals. */
  rounded?: boolean
  /** Tabular figures, so changing numbers do not jitter. */
  tabular?: boolean
  align?: TextStyle['textAlign']
}

/**
 * The one text component. Scales with Dynamic Type / font scale (RN's default),
 * picks the platform's own type ramp, and colours from the system palette.
 */
export function Text({
  variant = 'body',
  tone = 'primary',
  color,
  weight,
  rounded,
  tabular,
  align,
  style,
  ...rest
}: TextProps) {
  const theme = useTheme()
  const toneColor: Record<TextTone, ColorValue> = {
    primary: theme.text,
    secondary: theme.textMuted,
    tertiary: theme.textFaint,
    tint: theme.tint,
    onTint: theme.onTint,
    uncertain: theme.uncertain,
    safety: theme.safety,
  }
  return (
    <RNText
      // iOS: scale with UIFontMetrics for this text style, the curve UIKit
      // uses — big styles grow less than body text (Large Title tops out at
      // 60 pt at the largest accessibility size, body at 53 pt) instead of one
      // multiplier for everything.
      {...(Platform.OS === 'ios' ? { dynamicTypeRamp: variant } : {})}
      {...rest}
      style={[
        typeScale[variant],
        { color: color ?? toneColor[tone] },
        weight ? { fontWeight: weight } : null,
        rounded && roundedFamily ? { fontFamily: roundedFamily } : null,
        tabular ? { fontVariant: ['tabular-nums'] } : null,
        align ? { textAlign: align } : null,
        style,
        // A capped size with a fixed line height is measured with the uncapped
        // line height (the box grows, the glyphs don't), so capped text uses the
        // font's own line height instead.
        rest.maxFontSizeMultiplier != null ? { lineHeight: undefined } : null,
      ]}
    />
  )
}
