import { Host, Picker, Text } from '@expo/ui/swift-ui'
import { accessibilityLabel as a11yLabel, pickerStyle, tag } from '@expo/ui/swift-ui/modifiers'
import type { StyleProp, ViewStyle } from 'react-native'
import { useTheme } from '../theme/ThemeProvider'

export interface SegmentedProps<T extends string> {
  options: ReadonlyArray<{ value: T; label: string }>
  value: T
  onChange: (value: T) => void
  accessibilityLabel?: string
  style?: StyleProp<ViewStyle>
}

/** iOS: SwiftUI `Picker` with the segmented style — a real UISegmentedControl. */
export function Segmented<T extends string>({ options, value, onChange, accessibilityLabel, style }: SegmentedProps<T>) {
  const theme = useTheme()
  return (
    <Host
      matchContents={{ vertical: true }}
      colorScheme={theme.isDark ? 'dark' : 'light'}
      style={[{ alignSelf: 'stretch' }, style]}
    >
      <Picker<string>
        selection={value}
        onSelectionChange={(v) => {
          const next = options.find((o) => o.value === v)
          if (next && next.value !== value) onChange(next.value)
        }}
        modifiers={[pickerStyle('segmented'), ...(accessibilityLabel ? [a11yLabel(accessibilityLabel)] : [])]}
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
