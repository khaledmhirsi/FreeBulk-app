import { useEffect } from 'react'
import { AppState, Platform } from 'react-native'
import { brandDark, brandLight } from '../src/theme/tokens'
import { getTodayTimeline, onLogChanged } from '../src/widgets/snapshot'
import type { TodayWidgetProps, WidgetPalette } from './TodayWidget'

function paletteOf(b: typeof brandLight): WidgetPalette {
  return { nutrition: b.nutrition, protein: b.protein, uncertain: b.uncertain }
}

const PALETTE: TodayWidgetProps['palette'] = { light: paletteOf(brandLight), dark: paletteOf(brandDark) }

/**
 * Keeps the Today widget in step with the log.
 *
 * Pushes a fresh snapshot on launch, whenever anything that moves today's
 * numbers is written (every `onLogChanged` kind, including 'draft' so a
 * pending scan shows up), and when the app returns to the foreground. The
 * timeline (`buildTimeline`) also re-renders at each meal-slot boundary and at
 * local midnight, when the widget starts the new day from the protein target
 * instead of showing yesterday's numbers as today.
 *
 * On Android the same triggers ask react-native-android-widget to redraw;
 * the widget reads the log itself (widgets/AndroidTodayWidget.tsx), and the
 * call does nothing when no widget is placed. Failures are swallowed on both:
 * a widget that cannot refresh must never break logging.
 */
export function useWidgetSync(enabled: boolean): void {
  useEffect(() => {
    if (!enabled || (Platform.OS !== 'ios' && Platform.OS !== 'android')) return
    let alive = true

    const pushAndroid = async () => {
      try {
        const { requestWidgetUpdate } = await import('react-native-android-widget')
        const { ANDROID_WIDGET_NAME, renderAndroidToday } = await import('./AndroidTodayWidget')
        if (!alive) return
        await requestWidgetUpdate({ widgetName: ANDROID_WIDGET_NAME, renderWidget: renderAndroidToday })
      } catch {
        // Native module missing (Expo Go, or a build made before the plugin was added).
      }
    }

    const pushIos = async () => {
      try {
        // Lazy-load the widget module so Expo Go (which lacks the native
        // ExpoWidgets module) never hits the top-level `requireNativeModule`
        // call inside expo-widgets. The dynamic import is only reached on iOS
        // when we actually need to push a timeline update.
        const { todayWidget } = await import('./TodayWidget')
        const entries = await getTodayTimeline()
        if (!alive) return
        todayWidget.updateTimeline(
          entries.map(({ date, snapshot }) => ({
            date,
            // The native bridge rejects null inside props, so absent values are
            // dropped; the layout treats a missing field as unknown.
            props: JSON.parse(
              JSON.stringify({ ...snapshot, palette: PALETTE }, (_k, v: unknown) => (v === null ? undefined : v)),
            ) as TodayWidgetProps,
          })),
        )
      } catch {
        // No widget extension in this build (SKIP_WIDGETS=1), Expo Go, or no App Group.
      }
    }

    const push = Platform.OS === 'android' ? pushAndroid : pushIos
    void push()
    const unsubscribe = onLogChanged(() => void push())
    const appState = AppState.addEventListener('change', (state) => {
      if (state === 'active') void push()
    })
    return () => {
      alive = false
      unsubscribe()
      appState.remove()
    }
  }, [enabled])
}
