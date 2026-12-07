import * as Haptics from 'expo-haptics'
import { Platform } from 'react-native'

/**
 * Haptics by meaning, not by motor pattern.
 *
 * iOS uses the system feedback generators (notification, impact, selection).
 * Android uses the platform haptic constants through
 * `performAndroidHapticsAsync`, which follow the user's system haptics setting
 * and need no VIBRATE permission, unlike the Vibrator-backed calls.
 *
 * Fire-and-forget: a device with no haptic engine, or a platform with none,
 * must never fail the action that asked for the tap.
 */

const ANDROID = Platform.OS === 'android'
const { AndroidHaptics, ImpactFeedbackStyle, NotificationFeedbackType } = Haptics

const fire = (run: () => Promise<void>) => () => {
  void run().catch(() => undefined)
}

export const haptics = {
  /** Something finished well: a meal logged, a quest done, a target reached. */
  success: fire(() =>
    ANDROID ? Haptics.performAndroidHapticsAsync(AndroidHaptics.Confirm) : Haptics.notificationAsync(NotificationFeedbackType.Success),
  ),
  /** An action was refused or needs attention. Not for going over a target. */
  warning: fire(() =>
    ANDROID ? Haptics.performAndroidHapticsAsync(AndroidHaptics.Reject) : Haptics.notificationAsync(NotificationFeedbackType.Warning),
  ),
  /** A value changed under the finger: a picker step, a segment, a chart scrub. */
  selection: fire(() => (ANDROID ? Haptics.performAndroidHapticsAsync(AndroidHaptics.Clock_Tick) : Haptics.selectionAsync())),
  /** A light confirmation of a tap: a habit ticked, a card turned. */
  lightTap: fire(() =>
    ANDROID ? Haptics.performAndroidHapticsAsync(AndroidHaptics.Context_Click) : Haptics.impactAsync(ImpactFeedbackStyle.Light),
  ),
} as const
