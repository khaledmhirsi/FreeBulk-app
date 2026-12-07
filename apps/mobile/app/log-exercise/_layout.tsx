import { Stack } from 'expo-router'
import { useTheme } from '../../src/theme/ThemeProvider'
import { formHeaderOptions, modalScreenOptions } from '../../src/ui/navigation'

/**
 * Log exercise is its own stack inside the modal, so each step pushes with the
 * system back button and the edge swipe.
 */
export default function LogExerciseStack() {
  const theme = useTheme()
  const { presentation: _presentation, ...header } = modalScreenOptions(theme)
  return (
    <Stack screenOptions={{ ...header, ...formHeaderOptions(theme) }}>
      <Stack.Screen name="index" options={{ title: 'Log Exercise' }} />
      <Stack.Screen name="intensity" options={{ title: 'Exercise' }} />
      <Stack.Screen name="describe" options={{ title: 'Describe Workout' }} />
      <Stack.Screen name="manual" options={{ title: 'Manual' }} />
    </Stack>
  )
}
