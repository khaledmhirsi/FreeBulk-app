import {
  Host,
  SegmentedButton,
  SingleChoiceSegmentedButtonRow,
  Text,
} from '@expo/ui/jetpack-compose'
import { fillMaxWidth, semantics } from '@expo/ui/jetpack-compose/modifiers'
import type { SegmentedProps } from './Segmented'

export type { SegmentedProps } from './Segmented'

/** Android: Material 3 single-choice segmented buttons. */
export function Segmented<T extends string>({ options, value, onChange, accessibilityLabel, style }: SegmentedProps<T>) {
  return (
    <Host matchContents={{ vertical: true }} style={[{ alignSelf: 'stretch' }, style]}>
      <SingleChoiceSegmentedButtonRow
        modifiers={[fillMaxWidth(), ...(accessibilityLabel ? [semantics({ contentDescription: accessibilityLabel })] : [])]}
      >
        {options.map((o) => (
          <SegmentedButton
            key={o.value}
            selected={o.value === value}
            onClick={() => {
              if (o.value !== value) onChange(o.value)
            }}
          >
            <SegmentedButton.Label>
              <Text>{o.label}</Text>
            </SegmentedButton.Label>
          </SegmentedButton>
        ))}
      </SingleChoiceSegmentedButtonRow>
    </Host>
  )
}
