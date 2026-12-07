import { Button, HStack, Host, Image, Menu, Section, Text } from '@expo/ui/swift-ui'
import { contentShape, font, foregroundStyle, frame, shapes } from '@expo/ui/swift-ui/modifiers'
import type { ColorValue } from 'react-native'
import { useTheme } from '../theme/ThemeProvider'
import { MIN_TAP_TARGET } from '../theme/tokens'

export interface ChoiceOption {
  key: string
  label: string
  /** Shown after the label, e.g. "52 kcal / 100 g". */
  detail?: string
  selected?: boolean
}

export interface ChoiceMenuProps {
  /** The trigger text, e.g. "Not right? Choose the food". */
  label: string
  title?: string
  options: ReadonlyArray<ChoiceOption>
  onSelect: (key: string) => void
  tint?: ColorValue
}

/**
 * A pull-down list of choices with the current one checked — a native UIMenu
 * on iOS (SwiftUI `Menu`), a Material dropdown on Android.
 */
export function ChoiceMenu({ label, title, options, onSelect, tint }: ChoiceMenuProps) {
  const theme = useTheme()
  const color = tint ?? theme.tint
  return (
    <Host matchContents colorScheme={theme.isDark ? 'dark' : 'light'}>
      <Menu
        label={
          <HStack spacing={4} modifiers={[frame({ minHeight: MIN_TAP_TARGET }), contentShape(shapes.rectangle())]}>
            <Text modifiers={[font({ textStyle: 'subheadline', weight: 'semibold' }), foregroundStyle(color)]}>{label}</Text>
            <Image systemName="chevron.up.chevron.down" size={12} modifiers={[foregroundStyle(color)]} />
          </HStack>
        }
      >
        <Section {...(title ? { title } : {})}>
          {options.map((o) => (
            <Button
              key={o.key}
              label={o.detail ? `${o.label} · ${o.detail}` : o.label}
              {...(o.selected ? { systemImage: 'checkmark' as const } : {})}
              onPress={() => onSelect(o.key)}
            />
          ))}
        </Section>
      </Menu>
    </Host>
  )
}
