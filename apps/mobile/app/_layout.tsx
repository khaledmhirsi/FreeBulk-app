import { Stack, ThemeProvider as NavigationThemeProvider, router, useRootNavigationState, useSegments, type ErrorBoundaryProps } from 'expo-router'
import { StatusBar } from 'expo-status-bar'
import Storage from 'expo-sqlite/kv-store'
import { useEffect, useState } from 'react'
import { Platform, View } from 'react-native'
import { setLogDay } from '../src/data/log-day'
import { db } from '../src/data/repo'
import '../src/diagnostics/crash'
import { errorLine, errorText } from '../src/diagnostics/errors'
import { GestureHandlerRootView } from 'react-native-gesture-handler'
import { SafeAreaProvider } from 'react-native-safe-area-context'
import { startBackgroundServices } from '../src/services/start'
import { ThemeProvider, useTheme } from '../src/theme/ThemeProvider'
import { Button } from '../src/ui/Button'
import { CelebrationHost } from '../src/ui/Celebration'
import { formHeaderOptions, modalScreenOptions, navigationTheme, sheetScreenOptions } from '../src/ui/navigation'
import { Text } from '../src/ui/Text'

import { ONBOARDING_DONE_KEY } from '../src/onboarding/done-key'
import { gateTarget } from '../src/onboarding/gate-core'
import { useWidgetSync } from '../widgets/sync'
export { ONBOARDING_DONE_KEY }

/**
 * The entry gate.
 *
 * Onboarding runs once. The flag is written when the plan screen is dismissed,
 * and lives in the same SQLite-backed store as everything else rather than
 * introducing a second storage mechanism — one place for local state is one place
 * to export, wipe, and reason about.
 */
function useOnboardingGate() {
  const navState = useRootNavigationState()
  const segments = useSegments()
  const [checked, setChecked] = useState(false)

  useEffect(() => {
    // Navigating before the root navigator has mounted throws.
    if (!navState?.key || checked) return
    let alive = true
    void (async () => {
      const done = await Storage.getItem(ONBOARDING_DONE_KEY)
      if (!alive) return
      setChecked(true)
      // Entry rule only: later steps are reached by walking the flow, not by being the first screen.
      const target = gateTarget(done === 'true', segments)
      if (target) router.replace(target as never)
    })()
    return () => {
      alive = false
    }
  }, [navState?.key, segments, checked])

  // A freebulk://onboarding/* deep link after setup would re-run onboarding over
  // a real profile. A finished user lands on Home instead. Read-only: nothing is written.
  const inOnboarding = segments[0] === 'onboarding'
  useEffect(() => {
    if (!navState?.key || !checked || !inOnboarding) return
    let alive = true
    void Storage.getItem(ONBOARDING_DONE_KEY).then((done) => {
      if (alive && done === 'true') router.replace('/')
    })
    return () => {
      alive = false
    }
  }, [navState?.key, checked, inOnboarding])
}

/** A reminder tap opens the camera (the notification carries data.url). */
function useReminderTaps(ready: boolean) {
  // Android waits for `ready`: the Stack is mounted, so a push from a cold-start tap has a navigator to land in.
  // iOS subscribes once at mount, as it always has.
  const go = Platform.OS === 'android' ? ready : true
  useEffect(() => {
    if (!go || (Platform.OS !== 'ios' && Platform.OS !== 'android')) return
    let sub: { remove: () => void } | null = null
    let alive = true
    void import('expo-notifications')
      .then((Notifications) => {
        if (!alive) return
        const open = (response: { notification: { request: { content: { data?: Record<string, unknown> } } } }) => {
          // Android keeps the last tap for the life of the process; cleared so a remount cannot replay it.
          if (Platform.OS === 'android') Notifications.clearLastNotificationResponse()
          if (response.notification.request.content.data?.url === 'freebulk://camera') {
            // A reminder is not a log on the day Summary may still show: it goes to today.
            setLogDay(null)
            router.push('/camera')
          }
        }
        sub = Notifications.addNotificationResponseReceivedListener(open)
        // Android: the tap that launched a killed app was emitted before this listener existed; the module keeps it.
        if (Platform.OS === 'android') {
          const last = Notifications.getLastNotificationResponse()
          if (last) open(last)
        }
      })
      .catch(() => undefined)
    return () => {
      alive = false
      sub?.remove()
    }
  }, [go])
}

/**
 * Open the user database once before anything else touches it.
 *
 * `db()` caches the handle only after opening and migrating, so the first
 * screens, the background services and the adaptive loop calling it at the same
 * moment would each open their own connection and lock each other out
 * ("database is locked"). Opening it here first serialises that. Tracked for the
 * data layer in docs/coordination/REQUESTS.md.
 */
function useUserDbReady(): boolean {
  const [ready, setReady] = useState(false)
  useEffect(() => {
    let alive = true
    void db()
      .catch(() => undefined)
      .then(() => {
        if (alive) setReady(true)
      })
    return () => {
      alive = false
    }
  }, [])
  return ready
}

function Root() {
  const theme = useTheme()
  const dbReady = useUserDbReady()
  useOnboardingGate()
  useEffect(() => (dbReady ? startBackgroundServices() : undefined), [dbReady])
  useReminderTaps(dbReady)
  // One subscription for the whole app: the Today widget follows every log change.
  useWidgetSync(dbReady)

  const modal = modalScreenOptions(theme)
  const sheet = sheetScreenOptions(theme)
  // A full screen pushed over the tabs: the modal's navigation bar, with the system back button.
  const { presentation: _presentation, ...pushed } = modal

  if (!dbReady) return <View style={{ flex: 1, backgroundColor: theme.bg }} />

  return (
    <NavigationThemeProvider value={navigationTheme(theme)}>
      <StatusBar style="auto" />
      <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: theme.bg } }}>
        <Stack.Screen name="(tabs)" />
        <Stack.Screen name="onboarding" />
        {/* The camera owns the whole screen, like the system Camera. */}
        {/* Android fades: its slide down on close was slow. */}
        <Stack.Screen
          name="camera"
          options={{ presentation: 'fullScreenModal', animation: Platform.OS === 'android' ? 'fade' : 'slide_from_bottom' }}
        />
        {/* Page sheets with a real navigation bar: swipe down to dismiss. */}
        <Stack.Screen name="result" options={{ ...modal, title: 'Review' }} />
        <Stack.Screen name="food-search" options={{ ...modal, title: 'Search Foods' }} />
        <Stack.Screen name="saved-foods" options={{ ...modal, title: 'My Meals' }} />
        <Stack.Screen name="meal" options={{ ...modal, title: 'Meal' }} />
        <Stack.Screen name="share-meal" options={{ ...modal, title: 'Share' }} />
        <Stack.Screen name="quick-add" options={{ ...modal, ...formHeaderOptions(theme), title: 'Quick Add' }} />
        <Stack.Screen name="describe" options={{ ...modal, ...formHeaderOptions(theme), title: 'Describe Meal' }} />
        <Stack.Screen name="fast-meals" options={{ ...modal, title: 'My Meals' }} />
        <Stack.Screen name="staples" options={{ ...modal, title: 'Staples List' }} />
        <Stack.Screen name="edit-goals" options={{ ...modal, ...formHeaderOptions(theme), title: 'Edit Targets' }} />
        <Stack.Screen name="change-goal" options={{ ...modal, ...formHeaderOptions(theme), title: 'Change Goal' }} />
        <Stack.Screen name="provider-settings" options={{ ...modal, title: 'Set Up Photo Scan' }} />
        <Stack.Screen name="accuracy" options={{ ...modal, title: 'How Accurate Is This?' }} />
        <Stack.Screen name="weekly" options={{ ...modal, title: 'Weekly Review' }} />
        <Stack.Screen name="learn" options={{ ...modal, title: 'Learn' }} />
        {/* The dial's handles are dragged up and down, which is also the sheet's dismiss drag: Done closes it. */}
        <Stack.Screen name="sleep" options={{ ...modal, title: 'Sleep', gestureEnabled: false }} />
        {/* A workout in progress and a saved one are full screens; picking an exercise is a sheet over the workout. */}
        {/* Edge swipe only: iOS 26's swipe from anywhere would pop the screen from a drag on the set editor. */}
        <Stack.Screen name="workout" options={{ ...pushed, title: 'Workout', fullScreenGestureEnabled: false }} />
        <Stack.Screen name="workout-detail" options={{ ...pushed, title: 'Workout' }} />
        <Stack.Screen name="workout-exercise" options={{ ...modal, title: 'Add Exercise' }} />
        {/* Its own nested stack, so each step pushes with the system back button. */}
        <Stack.Screen name="log-exercise" options={{ presentation: 'modal' }} />
        {/* Short tasks: a form sheet that rests at its content height. */}
        <Stack.Screen name="log-weight" options={{ ...sheet, ...formHeaderOptions(theme), title: 'Weight' }} />
        <Stack.Screen name="fix-result" options={{ ...sheet, title: 'Fix Result' }} />
        <Stack.Screen name="save-meal" options={{ ...sheet, title: 'Save Meal' }} />
      </Stack>
      {/* After the Stack, so it paints over every tab and screen. */}
      <CelebrationHost />
    </NavigationThemeProvider>
  )
}

export default function RootLayout() {
  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <SafeAreaProvider>
        <ThemeProvider>
          <Root />
        </ThemeProvider>
      </SafeAreaProvider>
    </GestureHandlerRootView>
  )
}

/**
 * A screen that threw while rendering. Expo Router shows this in its place, so
 * the failure has a name (APP-RENDER) and a cause instead of a blank app.
 */
export function ErrorBoundary(props: ErrorBoundaryProps) {
  // Rendered in place of RootLayout, so its providers are gone: the theme is mounted again here.
  return (
    <ThemeProvider>
      <RenderError {...props} />
    </ThemeProvider>
  )
}

function RenderError({ error, retry }: ErrorBoundaryProps) {
  const theme = useTheme()
  return (
    <View style={{ flex: 1, justifyContent: 'center', padding: 24, gap: 12, backgroundColor: theme.bg }}>
      <Text variant="title2" align="center">
        This Screen Broke
      </Text>
      <Text variant="body" tone="secondary" align="center">
        Nothing you logged was changed. Take a screenshot of the line below so it can be fixed, then try again.
      </Text>
      <Text variant="footnote" tone="secondary" align="center" selectable>
        {errorLine('APP-RENDER', errorText(error))}
      </Text>
      <Button title="Try Again" onPress={() => void retry()} block />
    </View>
  )
}
