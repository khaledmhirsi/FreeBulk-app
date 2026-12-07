const { withMainActivity } = require('@expo/config-plugins')

/**
 * Health Connect's "privacy policy" link opens the app's Privacy screen.
 *
 * The link in Health Connect's permission screen starts MainActivity with one of two actions
 * (react-native-health-connect's plugin adds both entry points to the manifest): through
 * Android 13 ACTION_SHOW_PERMISSIONS_RATIONALE, from 14 on VIEW_PERMISSION_USAGE. Neither carries
 * a URL, so the router had nothing to follow and the user landed on whatever screen was open.
 * Google's Health Connect rules ask that this link shows how the app uses health data.
 *
 * This rewrites such an intent into a view of `<scheme>://privacy` before React Native reads it:
 * at launch (onCreate) and when the app is already running (onNewIntent). expo-router then
 * opens /privacy like any other deep link.
 */
const ON_CREATE = '  override fun onCreate(savedInstanceState: Bundle?) {\n'
const CLASS = 'class MainActivity : ReactActivity() {\n'

function addPrivacyLink(source, scheme) {
  if (source.includes('openPrivacyFromHealth')) return source
  if (!source.includes(CLASS) || !source.includes(ON_CREATE)) {
    throw new Error('withHealthPrivacyLink: MainActivity.kt no longer has the class line or onCreate this plugin edits.')
  }
  if (source.includes('fun onNewIntent')) {
    throw new Error('withHealthPrivacyLink: MainActivity.kt already overrides onNewIntent; merge the call to openPrivacyFromHealth into it.')
  }
  const methods = `  // Health Connect's privacy policy link opens the Privacy screen (plugins/withHealthPrivacyLink.js).
  private fun openPrivacyFromHealth(intent: android.content.Intent?) {
    if (intent == null) return
    if (intent.action == "androidx.health.ACTION_SHOW_PERMISSIONS_RATIONALE" || intent.action == "android.intent.action.VIEW_PERMISSION_USAGE") {
      intent.action = android.content.Intent.ACTION_VIEW
      intent.data = android.net.Uri.parse("${scheme}://privacy")
    }
  }

  override fun onNewIntent(intent: android.content.Intent) {
    openPrivacyFromHealth(intent)
    super.onNewIntent(intent)
  }

`
  return source.replace(CLASS, CLASS + methods).replace(ON_CREATE, `${ON_CREATE}    openPrivacyFromHealth(intent)\n`)
}

module.exports = function withHealthPrivacyLink(config) {
  const scheme = Array.isArray(config.scheme) ? config.scheme[0] : config.scheme
  if (!scheme) throw new Error('withHealthPrivacyLink: the app config has no scheme to link to.')
  return withMainActivity(config, (cfg) => {
    cfg.modResults.contents = addPrivacyLink(cfg.modResults.contents, scheme)
    return cfg
  })
}
module.exports.addPrivacyLink = addPrivacyLink
