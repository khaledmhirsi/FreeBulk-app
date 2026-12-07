import type { ReactNode } from 'react'
import { Platform, StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native'
import { useTheme } from '../theme/ThemeProvider'
import { Icon, type IconName } from './Icon'
import { Text } from './Text'

export type NoticeTone = 'neutral' | 'uncertain' | 'safety' | 'info'

/**
 * An inline explanation box.
 *
 *   uncertain — violet: an estimate, an assumption, something worth checking.
 *   safety    — red: ONLY for safety (a target below the safe floor). Never
 *               for food, a missed goal, or an ordinary error like a failed
 *               key or a failed search; those are neutral.
 *   neutral   — grey fill for plain context and ordinary errors.
 *   info      — the tint container, for "here is how this works".
 */
export function Notice({
  tone = 'neutral',
  icon,
  title,
  children,
  style,
}: {
  tone?: NoticeTone
  icon?: IconName
  title?: string
  children?: ReactNode
  style?: StyleProp<ViewStyle>
}) {
  const theme = useTheme()
  const bg =
    tone === 'uncertain' ? theme.uncertainBg : tone === 'safety' ? theme.safetyBg : tone === 'info' ? theme.tintContainer : theme.bgSunken
  const accent =
    tone === 'uncertain' ? theme.uncertain : tone === 'safety' ? theme.safety : tone === 'info' ? theme.tint : theme.textMuted
  const defaultIcon: IconName = tone === 'safety' ? 'info' : tone === 'uncertain' ? 'sparkles' : 'info'
  return (
    <View
      style={[styles.box, { backgroundColor: bg }, style]}
      accessible
      accessibilityRole={tone === 'safety' ? 'alert' : 'text'}
    >
      <Icon name={icon ?? defaultIcon} size={18} color={accent} weight="semibold" scaleWithText style={{ marginTop: 1 }} />
      <View style={{ flex: 1, gap: 2 }}>
        {title ? (
          <Text variant="subheadline" weight="600">
            {title}
          </Text>
        ) : null}
        {typeof children === 'string' ? (
          <Text variant="subheadline" tone={title ? 'secondary' : 'primary'}>
            {children}
          </Text>
        ) : (
          children
        )}
      </View>
    </View>
  )
}

const styles = StyleSheet.create({
  box: {
    flexDirection: 'row',
    gap: 10,
    padding: 14,
    borderRadius: Platform.OS === 'ios' ? 18 : 16,
    borderCurve: 'continuous',
  },
})
