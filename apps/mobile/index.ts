// The app's JS entry ("main" in package.json). expo-router's own entry first, so iOS starts exactly as before.
import 'expo-router/entry'
import { Platform } from 'react-native'

// The Android widget's headless task must be registered at bundle load, outside any React tree.
// Lazy so iOS never loads the widget code.
if (Platform.OS === 'android') {
  try {
    const { registerWidgetTaskHandler } = require('react-native-android-widget') as typeof import('react-native-android-widget')
    const { androidWidgetTaskHandler } = require('./widgets/AndroidTodayWidget') as typeof import('./widgets/AndroidTodayWidget')
    registerWidgetTaskHandler(androidWidgetTaskHandler)
  } catch {
    // The library's TurboModule lookup throws when its native code is not linked (Expo Go): the app must still start.
  }
}
