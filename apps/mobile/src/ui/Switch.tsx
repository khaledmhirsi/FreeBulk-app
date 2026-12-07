import { Switch as RNSwitch } from 'react-native'

export interface SwitchProps {
  value: boolean
  onValueChange: (value: boolean) => void
  disabled?: boolean
  accessibilityLabel?: string
  /**
   * The surrounding row owns the tap and the accessibility element (Material
   * "whole row toggles" pattern). The switch is drawn but not separately focusable.
   */
  decorative?: boolean
}

/** iOS: RN's Switch is UISwitch itself — system green, system haptics. */
export function Switch({ value, onValueChange, disabled, accessibilityLabel, decorative }: SwitchProps) {
  return (
    <RNSwitch
      value={value}
      onValueChange={onValueChange}
      disabled={disabled}
      {...(accessibilityLabel ? { accessibilityLabel } : {})}
      {...(decorative ? { accessibilityElementsHidden: true, importantForAccessibility: 'no-hide-descendants' as const } : {})}
    />
  )
}
