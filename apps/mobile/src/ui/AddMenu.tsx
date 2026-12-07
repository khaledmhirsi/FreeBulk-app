import { Button, Host, Image } from '@expo/ui/swift-ui'
import { accessibilityLabel as a11yLabel, buttonBorderShape, buttonStyle, contentShape, frame, shapes } from '@expo/ui/swift-ui/modifiers'
import { Stack } from 'expo-router'
import { useTheme } from '../theme/ThemeProvider'
import { IOS_PRE_GLASS } from '../theme/tokens'
import { AddSheet } from './AddSheet'
import { openAddMenu, useAddSheet } from './add-sheet-control'

/** The "+" is in the navigation bar on iOS, so content needs no extra bottom padding. */
export const ADD_MENU_CLEARANCE = 0

/**
 * iOS: the "+" lives in every tab's navigation bar as a native UIBarButtonItem (Liquid Glass on
 * iOS 26), so it is always one tap away. It opens the camera with photo scan set up, else the Add sheet.
 *
 * `inTitleRow`: for a tab with no navigation bar (TabTitleRow), the same "+" as a 44 pt SwiftUI control in that row.
 * `onPress`: in place of openAddMenu, for a screen that must close its own sheet first.
 */
export function AddMenu({ inTitleRow = false, onPress = () => openAddMenu() }: { inTitleRow?: boolean; onPress?: () => void }) {
  const sheet = useAddSheet()
  return (
    <>
      {inTitleRow ? (
        <TitleRowPlus onPress={onPress} />
      ) : (
        <Stack.Toolbar placement="right">
          <Stack.Toolbar.Button icon="plus" accessibilityLabel="Add to log" onPress={onPress} />
        </Stack.Toolbar>
      )}
      <AddSheet {...sheet} />
    </>
  )
}

/** The glass circle as Button.tsx draws its secondary style: clear glass on iOS 26, bordered before it. */
function TitleRowPlus({ onPress }: { onPress: () => void }) {
  const theme = useTheme()
  // shortcut: the glass padding around a 32 pt label makes about 44 pt; measure on device if it looks off.
  return (
    <Host matchContents colorScheme={theme.isDark ? 'dark' : 'light'}>
      <Button
        onPress={onPress}
        modifiers={[buttonStyle(IOS_PRE_GLASS ? 'bordered' : 'glass'), buttonBorderShape('circle'), a11yLabel('Add to log')]}
      >
        <Image systemName="plus" size={20} modifiers={[frame({ width: 32, height: 32 }), contentShape(shapes.circle())]} />
      </Button>
    </Host>
  )
}
