import { DropdownMenu, DropdownMenuItem, Host, Text, TextButton } from '@expo/ui/jetpack-compose'
import { useState } from 'react'
import { useTheme } from '../theme/ThemeProvider'
import type { ChoiceMenuProps } from './ChoiceMenu'
import { ComposeIcon } from './ComposeIcon.android'

export type { ChoiceMenuProps, ChoiceOption } from './ChoiceMenu'

/** Android: a Material 3 dropdown; the current choice is marked with a check. */
export function ChoiceMenu({ label, options, onSelect, tint }: ChoiceMenuProps) {
  const theme = useTheme()
  const [open, setOpen] = useState(false)
  return (
    <Host matchContents>
      <DropdownMenu expanded={open} onDismissRequest={() => setOpen(false)}>
        <DropdownMenu.Trigger>
          <TextButton onClick={() => setOpen(true)} colors={{ contentColor: tint ?? theme.tint }}>
            <Text>{label}</Text>
            <ComposeIcon name="dropDown" />
          </TextButton>
        </DropdownMenu.Trigger>
        <DropdownMenu.Items>
          {options.map((o) => (
            <DropdownMenuItem
              key={o.key}
              onClick={() => {
                setOpen(false)
                onSelect(o.key)
              }}
            >
              <DropdownMenuItem.Text>
                <Text>{`${o.label}${o.detail ? ` · ${o.detail}` : ''}`}</Text>
              </DropdownMenuItem.Text>
              {/* Trailing, so every label starts at the same edge whether or not it is the current choice. */}
              {o.selected ? (
                <DropdownMenuItem.TrailingIcon>
                  <ComposeIcon name="check" size={20} tint={theme.tint} />
                </DropdownMenuItem.TrailingIcon>
              ) : null}
            </DropdownMenuItem>
          ))}
        </DropdownMenu.Items>
      </DropdownMenu>
    </Host>
  )
}
