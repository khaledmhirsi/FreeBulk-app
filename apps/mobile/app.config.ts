import { createHash } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { ExpoConfig } from 'expo/config'

/**
 * App configuration.
 *
 * Every identity string lives in ONE place so the eventual rename is a one-file
 * change rather than a grep across the codebase. `FreeBulk` was chosen over the
 * research documents' working codename `Tally`.
 */
const NAME = 'FreeBulk'
const SLUG = 'freebulk'
const BUNDLE_ID = 'com.freebulk.app'
const SCHEME = 'freebulk'

/**
 * Apple will not issue a HealthKit-capable provisioning profile to a free
 * personal-team Apple ID — full stop, no signing setting routes around it.
 * ("Trying to Sign the app but it doesn't work" reproduced: with a free team
 * selected and Automatic signing on, the real Xcode error is "Provisioning
 * profile ... doesn't include the HealthKit capability / entitlement" — a
 * platform restriction, not a bug in this project's signing config.) HealthKit
 * is additive (README: "Health reconnect"), and src/health/healthkit.ts is
 * already written to degrade gracefully when it is unavailable, so a free-team
 * builder can opt out of the entitlement entirely and get everything else:
 *
 *   SKIP_HEALTHKIT=1 npm run prebuild
 */
const SKIP_HEALTHKIT = process.env.SKIP_HEALTHKIT === '1'

/**
 * Home- and Lock-Screen widgets (expo-widgets) add a WidgetKit extension with
 * its own bundle id (`com.freebulk.app.ExpoWidgetsTarget`) and an App Group
 * (`group.com.freebulk.app`) the app and widget share. A personal team that
 * cannot sign either of those can opt out, exactly like HealthKit:
 *
 *   SKIP_WIDGETS=1 npm run prebuild
 *
 * The app runs the same either way; widget updates become no-ops.
 */
const SKIP_WIDGETS = process.env.SKIP_WIDGETS === '1'

/**
 * Health Connect (Android): exactly what src/health/healthconnect.ts requests,
 * nothing more. Keep the two lists in step.
 */
const HEALTH_CONNECT_PERMISSIONS = [
  'android.permission.health.READ_STEPS',
  'android.permission.health.READ_ACTIVE_CALORIES_BURNED',
  'android.permission.health.READ_EXERCISE',
  'android.permission.health.READ_WEIGHT',
  'android.permission.health.WRITE_NUTRITION',
  'android.permission.health.WRITE_WEIGHT',
]

// One sentence for Info.plist and the expo-camera plugin: the plugin's value wins
// over ios.infoPlist, so giving them different strings ships the shorter one.
const CAMERA_USAGE =
  'FreeBulk uses your camera to photograph meals and nutrition labels. A photo you scan is sent only to the AI provider you connect; without one, photos stay on your device.'
const PHOTOS_USAGE =
  'FreeBulk lets you pick a meal photo from your library to scan. A photo you scan is sent only to the AI provider you connect.'
const PHOTOS_ADD_USAGE = 'FreeBulk saves a meal photo or share image to your library when you ask it to.'

/**
 * Which food database this build ships: the hash of assets/nutrition.db, read when the config is
 * evaluated (the native build, or the dev server). The app compares it with the copy on the phone
 * and replaces that copy when they differ (src/db/expo-adapter.ts `openCorpus`). Null when the
 * file has not been built yet (`npm run data:build`).
 */
const CORPUS_PATH = join(__dirname, 'assets', 'nutrition.db')
const CORPUS = existsSync(CORPUS_PATH) ? createHash('md5').update(readFileSync(CORPUS_PATH)).digest('hex') : null

const config: ExpoConfig = {
  name: NAME,
  slug: SLUG,
  version: '1.0.0',
  icon: './assets/icon.png',
  orientation: 'portrait',
  // Deep links carry widget taps and notification actions straight to a screen.
  scheme: SCHEME,
  userInterfaceStyle: 'automatic',
  // No `newArchEnabled` flag: the New Architecture is the default in SDK 57 and
  // the option was removed from ExpoConfig entirely. Setting it is now a
  // typecheck error, which is how this was caught.

  ios: {
    bundleIdentifier: BUNDLE_ID,
    supportsTablet: false,
    infoPlist: {
      // Required by App Store review, and true: there is no server we operate,
      // so there is no non-exempt encryption to declare.
      ITSAppUsesNonExemptEncryption: false,
      NSCameraUsageDescription: CAMERA_USAGE,
      NSPhotoLibraryUsageDescription: PHOTOS_USAGE,
      NSPhotoLibraryAddUsageDescription: PHOTOS_ADD_USAGE,
      // No NSFaceIDUsageDescription:
      // nothing calls LocalAuthentication and SecureStore never sets requireAuthentication.
    },
    // Required-reason APIs (App Store rejects a build whose manifest misses one).
    // Reasons are copied from the manifests the installed pods ship, not chosen here:
    // React Native core (C617.1, CA92.1, 35F9.1) and expo-file-system (0A2A.1, 3B52.1,
    // E174.1, 85F4.1). 1C8F.1 is the App Group defaults expo-widgets shares with the
    // widget. The widget extension gets its own manifest from
    // plugins/withWidgetPrivacyManifest.js (expo-widgets 57 writes none).
    privacyManifests: {
      NSPrivacyTracking: false,
      NSPrivacyTrackingDomains: [],
      NSPrivacyCollectedDataTypes: [],
      NSPrivacyAccessedAPITypes: [
        { NSPrivacyAccessedAPIType: 'NSPrivacyAccessedAPICategoryFileTimestamp', NSPrivacyAccessedAPITypeReasons: ['C617.1', '0A2A.1', '3B52.1'] },
        {
          NSPrivacyAccessedAPIType: 'NSPrivacyAccessedAPICategoryUserDefaults',
          NSPrivacyAccessedAPITypeReasons: SKIP_WIDGETS ? ['CA92.1'] : ['CA92.1', '1C8F.1'],
        },
        { NSPrivacyAccessedAPIType: 'NSPrivacyAccessedAPICategorySystemBootTime', NSPrivacyAccessedAPITypeReasons: ['35F9.1'] },
        { NSPrivacyAccessedAPIType: 'NSPrivacyAccessedAPICategoryDiskSpace', NSPrivacyAccessedAPITypeReasons: ['E174.1', '85F4.1'] },
      ],
    },
  },

  android: {
    package: BUNDLE_ID,
    adaptiveIcon: { foregroundImage: './assets/adaptive-icon.png', backgroundColor: '#0B0B0F' },
    // POST_NOTIFICATIONS is the Android 13+ runtime permission reminders ask for (expo-notifications merges it too; listed so it is deliberate).
    permissions: ['android.permission.CAMERA', 'android.permission.POST_NOTIFICATIONS', ...HEALTH_CONNECT_PERMISSIONS],
    // The log must not go to Google auto-backup. On Android 12+ this stops cloud
    // backup; device-to-device transfer still follows expo-secure-store's
    // extraction rules, which include only shared preferences (not the database)
    // and exclude the SecureStore keys.
    allowBackup: false,
    // No push: expo-notifications is linked for local reminders only. Its Firebase
    // Messaging dependency comes with it, but there is no google-services.json and no
    // push token is ever requested, so FCM never registers. Without the exact-alarm
    // permission, reminders use Android's inexact alarms and may arrive a little late.
    // The expo-camera barcode scanner is off (barcodeScannerEnabled: false), so its
    // play-services-code-scanner and ML Kit barcode-scanning dependencies are not linked.
    blockedPermissions: [
      'com.google.android.c2dm.permission.RECEIVE', // FCM push receive, merged in by expo-notifications; no push is used
      'android.permission.RECORD_AUDIO', // no audio is recorded
      'android.permission.SYSTEM_ALERT_WINDOW', // Expo template default; nothing draws over other apps
      'android.permission.READ_EXTERNAL_STORAGE', // expo-file-system; the app only uses its own folders and the system pickers
      'android.permission.WRITE_EXTERNAL_STORAGE',
      // Gallery access is add-only on iOS and uses the system picker on Android; no photo is ever read directly
      'android.permission.READ_MEDIA_IMAGES',
      'android.permission.READ_MEDIA_VIDEO',
      'android.permission.READ_MEDIA_AUDIO',
      'android.permission.READ_MEDIA_VISUAL_USER_SELECTED',
      'android.permission.USE_BIOMETRIC', // androidx.biometric via expo-secure-store; no biometric gate exists
      'android.permission.USE_FINGERPRINT',
      'com.google.android.finsky.permission.BIND_GET_INSTALL_REFERRER_SERVICE', // expo-application; install referrer is never read
      // Launcher badge permissions merged in by ShortcutBadger (via expo-notifications); the app never sets a badge count
      'com.sec.android.provider.badge.permission.READ',
      'com.sec.android.provider.badge.permission.WRITE',
      'com.htc.launcher.permission.READ_SETTINGS',
      'com.htc.launcher.permission.UPDATE_SHORTCUT',
      'com.sonyericsson.home.permission.BROADCAST_BADGE',
      'com.sonymobile.home.permission.PROVIDER_INSERT_BADGE',
      'com.anddoes.launcher.permission.UPDATE_COUNT',
      'com.majeur.launcher.permission.UPDATE_BADGE',
      'com.huawei.android.launcher.permission.CHANGE_BADGE',
      'com.huawei.android.launcher.permission.READ_SETTINGS',
      'com.huawei.android.launcher.permission.WRITE_SETTINGS',
      'android.permission.READ_APP_BADGE',
      'com.oppo.launcher.permission.READ_SETTINGS',
      'com.oppo.launcher.permission.WRITE_SETTINGS',
      'me.everything.badger.permission.BADGE_COUNT_READ',
      'me.everything.badger.permission.BADGE_COUNT_WRITE',
    ],
    // Opt in to the predictive back gesture (Android 13+); the default leaves it off.
    predictiveBackGestureEnabled: true,
  },

  plugins: [
    // The iOS 27 SDK (Xcode 27, required by Apple from April 2027) only launches apps on the UIScene life cycle.
    ['expo-build-properties', { ios: { enableSceneSupport: true } }],
    'expo-router',
    // microphonePermission false deletes the plugin's default microphone string; recordAudioAndroid
    // false stops it adding RECORD_AUDIO.
    ['expo-camera', { cameraPermission: CAMERA_USAGE, microphonePermission: false, recordAudioAndroid: false, barcodeScannerEnabled: false }],
    // cameraPermission must stay CAMERA_USAGE: false would block android CAMERA and delete NSCameraUsageDescription.
    ['expo-image-picker', { photosPermission: PHOTOS_USAGE, cameraPermission: CAMERA_USAGE, microphonePermission: false }],
    ['expo-media-library', { photosPermission: PHOTOS_USAGE, savePhotosPermission: PHOTOS_ADD_USAGE, granularPermissions: ['photo'] }],
    // false deletes the plugin's default Face ID string; there is no biometric gate.
    ['expo-secure-store', { faceIDPermission: false }],
    'expo-sqlite',
    // On-device text reading for scan photos; bundled model, nothing downloaded at runtime.
    ['rn-mlkit-ocr', { ocrModels: ['latin'], ocrUseBundled: true }],
    ...(SKIP_HEALTHKIT
      ? []
      : ([
          [
            '@kingstinct/react-native-healthkit',
            {
              // Both strings are required by App Review, and they must describe what we
              // actually do rather than what HealthKit could theoretically allow.
              NSHealthShareUsageDescription:
                'FreeBulk reads your steps and active energy to show your activity next to your food log and, if you turn that on, add the calories you burned to your daily target. It reads your workouts to mark training days, and your weight so you can fill in a weigh-in from Health.',
              NSHealthUpdateUsageDescription:
                'FreeBulk writes the meals you log (calories, protein, carbs and fat) and the weight you log to Health, so they sit alongside the rest of your health data.',
              // Background delivery is deliberately off. It is an extra entitlement, it
              // is a battery cost, and nothing here needs to react to a step count
              // while the app is closed.
              background: false,
            },
          ],
        ] as [string, Record<string, unknown>][])),
    // Health Connect's permission-rationale entry points (Android 13 and below: an intent
    // filter on MainActivity; 14+: a VIEW_PERMISSION_USAGE activity alias). The system intents
    // carry no URL, so the plugin after it turns them into a link to /privacy.
    'react-native-health-connect',
    './plugins/withHealthPrivacyLink',
    // connect-client needs minSdk 26; see the plugin's doc comment.
    './plugins/withHealthConnectMinSdk',
    // Android Today widget. expo-widgets' Android half is a stub, so Android uses this library;
    // the layout and its headless task handler are in widgets/AndroidTodayWidget.tsx (registered in index.ts).
    [
      'react-native-android-widget',
      {
        widgets: [
          {
            // Must match ANDROID_WIDGET_NAME in widgets/AndroidTodayWidget.tsx.
            name: 'FreeBulkToday',
            label: 'Today',
            description: 'Protein and calories left today, and what to eat next.',
            minWidth: '250dp',
            minHeight: '110dp',
            targetCellWidth: 4,
            targetCellHeight: 2,
            resizeMode: 'horizontal|vertical',
            // The library minimum (30 min): the widget redraws on its own past midnight.
            updatePeriodMillis: 1800000,
          },
        ],
      },
    ],
    ...(SKIP_WIDGETS
      ? []
      : ([
          // Before expo-widgets on purpose: see the plugin's doc comment.
          ['./plugins/withWidgetPrivacyManifest', {}],
          [
            'expo-widgets',
            {
              widgets: [
                {
                  // Must match createWidget('FreeBulkToday', …) in widgets/TodayWidget.tsx.
                  name: 'FreeBulkToday',
                  displayName: 'Today',
                  description: 'Protein and calories left today, and what to eat next.',
                  ios: {
                    supportedFamilies: [
                      'systemSmall',
                      'systemMedium',
                      'accessoryCircular',
                      'accessoryRectangular',
                      'accessoryInline',
                    ],
                  },
                },
              ],
            },
          ],
        ] as [string, Record<string, unknown>][])),
    // Android status-bar icon for reminders (see the plugin's doc comment for why not the full plugin).
    './plugins/withAndroidNotificationIcon',
    // Every builder signs with their own free Apple ID — see the plugin doc
    // comment for why this can only ever set the MODE (automatic), never a team.
    './plugins/withAutomaticSigning',
  ],

  experiments: { typedRoutes: true },

  extra: {
    // NEVER put an API key here. Keys are written only from runtime user input
    // into expo-secure-store — never from EXPO_PUBLIC_*, app config, .env, or EAS
    // secrets. Anything in `extra` ships in the bundle and is readable by anyone.
    bundleId: BUNDLE_ID,
    corpus: CORPUS,
    eas: {
      projectId: '26263b9a-0cf7-49a3-a882-a55cb67118e9',
    },
  },
}

export default config
