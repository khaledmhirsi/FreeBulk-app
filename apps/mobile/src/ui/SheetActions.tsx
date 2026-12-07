import { Stack } from 'expo-router'
import { Platform } from 'react-native'
import { Button } from './Button'

const IOS = Platform.OS === 'ios'

export interface SheetAction {
  label: string
  onPress: () => void
  disabled?: boolean
}

/**
 * Navigation-bar buttons for a modal sheet.
 *
 * iOS 26: a glass `xmark` to dismiss on the left and a prominent `checkmark` to
 * confirm on the right — the Calendar / Reminders pattern. Android: the system
 * back arrow dismisses, and the confirm action is a text button in the top app
 * bar, as in a Material full-screen dialog.
 */
export function SheetActions({ cancel, confirm }: { cancel?: SheetAction; confirm?: SheetAction }) {
  return (
    <>
      {cancel && IOS ? (
        <Stack.Toolbar placement="left">
          <Stack.Toolbar.Button icon="xmark" accessibilityLabel={cancel.label} onPress={cancel.onPress} {...(cancel.disabled ? { disabled: true } : {})} />
        </Stack.Toolbar>
      ) : null}
      {confirm && IOS ? (
        <Stack.Toolbar placement="right">
          <Stack.Toolbar.Button
            icon="checkmark"
            variant="prominent"
            accessibilityLabel={confirm.label}
            onPress={confirm.onPress}
            {...(confirm.disabled ? { disabled: true } : {})}
          />
        </Stack.Toolbar>
      ) : null}
      {/* Android: expo-router's Stack.Toolbar.Button renders nothing without an image icon, so a text action goes in headerRight. */}
      {confirm && !IOS ? (
        <Stack.Screen
          options={{
            headerRight: () => (
              <Button title={confirm.label} variant="plain" onPress={confirm.onPress} disabled={!!confirm.disabled} />
            ),
          }}
        />
      ) : null}
    </>
  )
}
