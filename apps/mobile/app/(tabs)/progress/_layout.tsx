import { Stack } from 'expo-router'
import { useTheme } from '../../../src/theme/ThemeProvider'
import { dayTabRootOptions, tabStackOptions } from '../../../src/ui/navigation'

/** A deep link to `weights` keeps Progress underneath so Back lands here. */
export const unstable_settings = { anchor: 'index' }

export default function ProgressStack() {
  const theme = useTheme()
  return (
    <Stack screenOptions={tabStackOptions(theme)}>
      <Stack.Screen name="index" options={{ title: 'Progress', ...dayTabRootOptions(theme) }} />
      <Stack.Screen name="weights" options={{ title: 'All Weigh-Ins', headerLargeTitleEnabled: false }} />
    </Stack>
  )
}
