import { Host, Switch as ComposeSwitch } from '@expo/ui/jetpack-compose'
import { View } from 'react-native'
import type { SwitchProps } from './Switch'

export type { SwitchProps } from './Switch'

/** Android: the Material 3 Compose Switch, coloured by the dynamic palette. */
export function Switch({ value, onValueChange, disabled, decorative }: SwitchProps) {
  return (
    <View
      pointerEvents={decorative ? 'none' : 'auto'}
      importantForAccessibility={decorative ? 'no-hide-descendants' : 'auto'}
    >
      <Host matchContents>
        <ComposeSwitch value={value} enabled={!disabled} onCheckedChange={onValueChange} />
      </Host>
    </View>
  )
}
