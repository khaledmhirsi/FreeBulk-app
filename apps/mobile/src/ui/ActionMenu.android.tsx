import {
  DropdownMenu,
  DropdownMenuItem,
  Host,
  IconButton,
  Text,
} from '@expo/ui/jetpack-compose'
import { semantics } from '@expo/ui/jetpack-compose/modifiers'
import { useState } from 'react'
import { useTheme } from '../theme/ThemeProvider'
import type { ActionMenuProps } from './ActionMenu'
import { ComposeIcon } from './ComposeIcon.android'

export type { ActionMenuProps, MenuAction } from './ActionMenu'

/** Android: Material 3 overflow menu (icon button + dropdown). */
export function ActionMenu({ actions, accessibilityLabel }: ActionMenuProps) {
  const theme = useTheme()
  const [open, setOpen] = useState(false)
  return (
    <Host matchContents>
      <DropdownMenu expanded={open} onDismissRequest={() => setOpen(false)}>
        <DropdownMenu.Trigger>
          <IconButton onClick={() => setOpen(true)} modifiers={[semantics({ contentDescription: accessibilityLabel })]}>
            <ComposeIcon name="ellipsis" tint={theme.textMuted} />
          </IconButton>
        </DropdownMenu.Trigger>
        <DropdownMenu.Items>
          {actions.map((a) => (
            <DropdownMenuItem
              key={a.label}
              onClick={() => {
                setOpen(false)
                a.onPress()
              }}
              {...(a.destructive ? { elementColors: { textColor: theme.safety } } : {})}
            >
              <DropdownMenuItem.Text>
                <Text>{a.label}</Text>
              </DropdownMenuItem.Text>
            </DropdownMenuItem>
          ))}
        </DropdownMenu.Items>
      </DropdownMenu>
    </Host>
  )
}
