import { Stack } from 'expo-router'
import { Platform } from 'react-native'
import { useTheme } from '../../src/theme/ThemeProvider'

/**
 * Onboarding runs in a native stack with the system navigation bar: the back
 * button (Liquid Glass on iOS 26, the Material arrow on Android) and the edge
 * swipe. The bar is opaque in the screen's own background colour, so it reads
 * as part of the page; content starts below it because each screen keeps its
 * actions docked outside the scroll view. Each step puts its progress view in
 * the title slot (see Chrome.tsx).
 */
export default function OnboardingLayout() {
  const theme = useTheme()
  return (
    <Stack
      screenOptions={{
        title: '',
        headerShown: true,
        headerBackButtonDisplayMode: 'minimal',
        headerShadowVisible: false,
        headerStyle: { backgroundColor: theme.bg },
        ...(Platform.OS === 'android' ? { headerTintColor: theme.text } : {}),
        contentStyle: { backgroundColor: theme.bg },
        gestureEnabled: true,
      }}
    >
      {/* The welcome screen is the root of the flow and has nothing to go back to. */}
      <Stack.Screen name="index" options={{ headerShown: false }} />
    </Stack>
  )
}
