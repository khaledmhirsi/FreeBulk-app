import { Button, Host, Image, Menu } from '@expo/ui/swift-ui'
import { accessibilityLabel as a11yLabel, contentShape, foregroundStyle, frame, shapes } from '@expo/ui/swift-ui/modifiers'
import { useTheme } from '../theme/ThemeProvider'
import { MIN_TAP_TARGET } from '../theme/tokens'
import { symbolFor, type SymbolName } from './Icon'

export interface MenuAction {
  label: string
  icon?: SymbolName
  destructive?: boolean
  onPress: () => void
}

export interface ActionMenuProps {
  actions: ReadonlyArray<MenuAction>
  /** Spoken name of the trigger, e.g. "More options for Run — 30 min". */
  accessibilityLabel: string
  icon?: SymbolName
  /** Minimum width and height of the trigger's tap area, in points. Defaults to the platform minimum. */
  minHitSize?: number
}

/** iOS: a SwiftUI `Menu` — a native UIMenu with system destructive styling. */
export function ActionMenu({ actions, accessibilityLabel, icon = 'ellipsis', minHitSize = MIN_TAP_TARGET }: ActionMenuProps) {
  const theme = useTheme()
  return (
    <Host matchContents colorScheme={theme.isDark ? 'dark' : 'light'}>
      <Menu
        label={
          <Image
            systemName={symbolFor(icon).ios}
            size={20}
            // The frame grows the label; the rectangle makes its empty margin tappable too.
            modifiers={[foregroundStyle('secondary'), frame({ minWidth: minHitSize, minHeight: minHitSize }), contentShape(shapes.rectangle())]}
          />
        }
        modifiers={[a11yLabel(accessibilityLabel)]}
      >
        {actions.map((a) => (
          <Button
            key={a.label}
            label={a.label}
            {...(a.icon ? { systemImage: symbolFor(a.icon).ios } : {})}
            role={a.destructive ? 'destructive' : 'default'}
            onPress={a.onPress}
          />
        ))}
      </Menu>
    </Host>
  )
}
