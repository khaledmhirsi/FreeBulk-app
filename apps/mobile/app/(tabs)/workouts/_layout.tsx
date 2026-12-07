import { Stack } from 'expo-router'
import { useTheme } from '../../../src/theme/ThemeProvider'
import { tabStackOptions } from '../../../src/ui/navigation'

export default function WorkoutsStack() {
  const theme = useTheme()
  return (
    <Stack screenOptions={tabStackOptions(theme)}>
      <Stack.Screen name="index" options={{ title: 'Workouts', headerShown: false }} />
    </Stack>
  )
}
