import type { ReactNode } from 'react'
import { Platform, StyleSheet, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { useTheme } from '../theme/ThemeProvider'
import { layout, space } from '../theme/tokens'
import { Text } from './Text'

export interface TabTitleRowProps {
  /** "Food", or a past day's name from tabTitle(). */
  title: string
  /** The right end of the title's row: the "+" and, on a past day, Today. */
  trailing?: ReactNode
}

const IOS = Platform.OS === 'ios'

/** The tab's title and its actions in one row. It pads the top inset itself: the screen sets `headerShown: false`. */
export function TabTitleRow({ title, trailing }: TabTitleRowProps) {
  const theme = useTheme()
  const { top } = useSafeAreaInsets()
  return (
    <View style={[styles.row, { paddingTop: top, backgroundColor: theme.bg }]}>
      <View style={styles.inner}>
        <Text variant="largeTitle" weight="700" accessibilityRole="header" style={styles.title}>
          {title}
        </Text>
        {trailing}
      </View>
    </View>
  )
}

const styles = StyleSheet.create({
  row: { paddingHorizontal: layout.screen },
  // The gap keeps a long past-day title off the buttons.
  inner: { flexDirection: 'row', alignItems: 'center', gap: space.sm, minHeight: IOS ? 52 : 72 },
  title: { flex: 1 },
})
