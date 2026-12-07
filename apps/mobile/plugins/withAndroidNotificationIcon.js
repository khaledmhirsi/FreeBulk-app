const { withNotificationsAndroid } = require('expo-notifications/plugin/build/withNotificationsAndroid')

/**
 * The Android half of the expo-notifications config plugin, for the status-bar
 * icon of a reminder. Without it Android draws the full-colour launcher icon as
 * a white blob. The full plugin is not used because its iOS half adds the push
 * entitlement (aps-environment), and this app sends no push.
 *
 * assets/notification-icon.png is assets/android-icon-monochrome.png cropped to
 * its shape and scaled to 96 px; Android uses only its alpha channel.
 */
module.exports = (config) => withNotificationsAndroid(config, { icon: './assets/notification-icon.png', color: '#3E7BFA' })
