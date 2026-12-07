import { DropdownMenu, DropdownMenuItem, Host, Text, TextButton } from '@expo/ui/jetpack-compose'
import { semantics } from '@expo/ui/jetpack-compose/modifiers'
import { useState } from 'react'
import { ComposeIcon } from './ComposeIcon.android'
import type { MenuPickerProps } from './MenuPicker'

export type { MenuPickerProps } from './MenuPicker'

/** Android: a Material 3 dropdown menu anchored to a text button showing the value. */
export function MenuPicker<T extends string>({ options, value, onChange, accessibilityLabel }: MenuPickerProps<T>) {
  const [open, setOpen] = useState(false)
  const current = options.find((o) => o.value === value)
  return (
    <Host matchContents>
      <DropdownMenu expanded={open} onDismissRequest={() => setOpen(false)}>
        <DropdownMenu.Trigger>
          {/* A description replaces the visible text for TalkBack, so it carries the value too. */}
          <TextButton
            onClick={() => setOpen(true)}
            modifiers={[semantics({ contentDescription: `${accessibilityLabel}, ${current?.label ?? ''}` })]}
          >
            <Text>{current?.label ?? ''}</Text>
            <ComposeIcon name="dropDown" />
          </TextButton>
        </DropdownMenu.Trigger>
        <DropdownMenu.Items>
          {options.map((o) => (
            <DropdownMenuItem
              key={o.value}
              onClick={() => {
                setOpen(false)
                if (o.value !== value) onChange(o.value)
              }}
            >
              <DropdownMenuItem.Text>
                <Text>{o.label}</Text>
              </DropdownMenuItem.Text>
            </DropdownMenuItem>
          ))}
        </DropdownMenu.Items>
      </DropdownMenu>
    </Host>
  )
}
