import { Stack } from 'expo-router'
import { useTheme } from '../../../src/theme/ThemeProvider'
import { dayTabRootOptions, tabStackOptions } from '../../../src/ui/navigation'

export default function HomeStack() {
  const theme = useTheme()
  return (
    <Stack screenOptions={tabStackOptions(theme)}>
      <Stack.Screen name="index" options={{ title: 'Home', ...dayTabRootOptions(theme) }} />
    </Stack>
  )
}
