const { withGradleProperties } = require('@expo/config-plugins')

/**
 * Raises the Android minSdk to 26 (Android 8.0) on every prebuild.
 *
 * WHY: react-native-health-connect links androidx.health.connect:connect-client,
 * whose manifest declares minSdk 26, and the library's own default is 26. The
 * React Native default this app would otherwise get is 24, and the manifest
 * merger refuses a library that needs a newer Android than the app. Health
 * Connect itself only runs on Android 9+, so phones on 7.x lose nothing Health
 * related, but they can no longer install the app at all.
 *
 * `android.minSdkVersion` is the gradle property the Expo version catalog reads
 * (expoAutolinking.useExpoVersionCatalog in settings.gradle), which is what
 * expo-build-properties would set; it is not installed, so this does the one line.
 */
const MIN_SDK = '26'

module.exports = function withHealthConnectMinSdk(config) {
  return withGradleProperties(config, (cfg) => {
    const props = cfg.modResults
    const existing = props.find((p) => p.type === 'property' && p.key === 'android.minSdkVersion')
    if (existing) {
      // Never lower a minSdk someone else raised.
      if (Number(existing.value) < Number(MIN_SDK)) existing.value = MIN_SDK
    } else {
      props.push({ type: 'property', key: 'android.minSdkVersion', value: MIN_SDK })
    }
    return cfg
  })
}
