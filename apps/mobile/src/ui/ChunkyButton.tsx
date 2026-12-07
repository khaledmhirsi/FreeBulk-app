import { useState, type ReactNode } from 'react'
import { Pressable, View } from 'react-native'
import { useTheme } from '../theme/ThemeProvider'
import { MIN_TAP_TARGET, palette, radius } from '../theme/tokens'
import { Text } from './Text'

export interface ChunkyButtonProps {
  title: string
  onPress: () => void
  size?: 'big' | 'small'
  variant?: 'primary' | 'card'
  disabled?: boolean
  accessibilityLabel?: string
  /** Content for the card variant; replaces the title. */
  children?: ReactNode
}

const EDGE = 4

/** The house raised button: an edge layer 4 pt below, the fill on top, which sinks 4 pt when pressed. */
export function ChunkyButton({ title, onPress, size = 'big', variant = 'primary', disabled, accessibilityLabel, children }: ChunkyButtonProps) {
  const theme = useTheme()
  const [pressed, setPressed] = useState(false)
  const height = Math.max(size === 'big' ? 54 : 44, MIN_TAP_TARGET)
  const card = variant === 'card'
  const fill = card ? theme.bgElevated : theme.chunky
  const edge = card ? theme.border : theme.chunkyEdge
  const down = pressed && !disabled
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? title}
      accessibilityState={{ disabled: !!disabled }}
      disabled={!!disabled}
      onPress={onPress}
      onPressIn={() => setPressed(true)}
      onPressOut={() => setPressed(false)}
      style={{ opacity: disabled ? 0.4 : 1, paddingBottom: EDGE }}
    >
      <View style={{ position: 'absolute', left: 0, right: 0, top: EDGE, bottom: 0, borderRadius: radius.md, backgroundColor: edge }} />
      <View
        style={{
          minHeight: height,
          borderRadius: radius.md,
          backgroundColor: fill,
          alignItems: 'center',
          justifyContent: 'center',
          paddingHorizontal: 16,
          transform: [{ translateY: down ? EDGE : 0 }],
        }}
      >
        {children ?? (
          <Text variant="headline" color={card ? theme.text : palette.white} align="center">
            {title}
          </Text>
        )}
      </View>
    </Pressable>
  )
}
