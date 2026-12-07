import { Host, Picker, Text } from '@expo/ui/swift-ui'
import { accessibilityLabel as a11yLabel, pickerStyle, tag } from '@expo/ui/swift-ui/modifiers'
import { useTheme } from '../theme/ThemeProvider'

export interface MenuPickerProps<T extends string> {
  options: ReadonlyArray<{ value: T; label: string }>
  value: T
  onChange: (value: T) => void
  accessibilityLabel: string
}

/**
 * iOS: SwiftUI `Picker` in the menu style — the current value with the
 * up/down chevrons, opening a native UIMenu. The Settings-app pattern.
 */
export function MenuPicker<T extends string>({ options, value, onChange, accessibilityLabel }: MenuPickerProps<T>) {
  const theme = useTheme()
  return (
    <Host matchContents colorScheme={theme.isDark ? 'dark' : 'light'}>
      <Picker<string>
        selection={value}
        onSelectionChange={(v) => {
          const next = options.find((o) => o.value === v)
          if (next && next.value !== value) onChange(next.value)
        }}
        modifiers={[pickerStyle('menu'), a11yLabel(accessibilityLabel)]}
      >
        {options.map((o) => (
          <Text key={o.value} modifiers={[tag(o.value)]}>
            {o.label}
          </Text>
        ))}
      </Picker>
    </Host>
  )
}
