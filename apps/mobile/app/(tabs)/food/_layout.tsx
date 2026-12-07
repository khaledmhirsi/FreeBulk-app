import { Stack } from 'expo-router'
import { useTheme } from '../../../src/theme/ThemeProvider'
import { tabStackOptions } from '../../../src/ui/navigation'

export default function FoodStack() {
  const theme = useTheme()
  return (
    <Stack screenOptions={tabStackOptions(theme)}>
      <Stack.Screen name="index" options={{ title: 'Food', headerShown: false }} />
    </Stack>
  )
}
