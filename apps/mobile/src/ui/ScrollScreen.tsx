import { forwardRef } from 'react'
import { ScrollView, type ScrollViewProps } from 'react-native'
import { useTheme } from '../theme/ThemeProvider'

/**
 * The scroll view every screen sits in.
 *
 * `contentInsetAdjustmentBehavior="automatic"` is what lets the native large
 * title collapse, the transparent iOS 26 header blur in over content, and the
 * Liquid Glass tab bar float above the last row — the scroll view has to be the
 * first view under the screen for UIKit to find it.
 */
export const ScrollScreen = forwardRef<ScrollView, ScrollViewProps>(function ScrollScreen(
  { style, contentContainerStyle, children, ...rest },
  ref,
) {
  const theme = useTheme()
  return (
    <ScrollView
      ref={ref}
      contentInsetAdjustmentBehavior="automatic"
      keyboardShouldPersistTaps="handled"
      keyboardDismissMode="interactive"
      // iOS: a focused field scrolls clear of the keyboard (gram fields on Review and Meal sat under it).
      automaticallyAdjustKeyboardInsets
      style={[{ flex: 1, backgroundColor: theme.bg }, style]}
      contentContainerStyle={[{ paddingBottom: 40 }, contentContainerStyle]}
      {...rest}
    >
      {children}
    </ScrollView>
  )
})
