/**
 * Notification permission for reminders: the decisions, with ZERO React Native
 * imports so they are tested under Node. scheduler.ts supplies the native module.
 *
 * The promises this file keeps:
 * - Nothing prompts unless it was asked to. The planner (launch, after a log)
 *   only reads; the Reminders switch in Profile is the one place that asks.
 * - Turning reminders on asks BEFORE saving: saving replans, and a plan made
 *   before the answer schedules nothing.
 * - A missing permission is explained under the switch, never a silent no-op.
 */

export type ReminderPermission = 'granted' | 'denied' | 'undetermined' | 'unavailable'

/** The slice of expo-notifications this needs. */
export interface PermissionModule {
  get: () => Promise<{ status: string; canAskAgain?: boolean }>
  request: () => Promise<{ status: string }>
}

export function permissionFrom(status: string): Exclude<ReminderPermission, 'unavailable'> {
  return status === 'granted' ? 'granted' : status === 'denied' ? 'denied' : 'undetermined'
}

/**
 * `ask` shows the system prompt, and only while the system still allows one. iOS shows it once
 * ("undetermined" until answered). Android 13+ reports "denied" before it has ever asked, with
 * `canAskAgain` true, so that also counts as askable.
 */
export async function resolvePermission(module: PermissionModule | null, ask: boolean): Promise<ReminderPermission> {
  if (!module) return 'unavailable'
  const now = await module.get()
  let status = now.status
  const state = permissionFrom(status)
  if (ask && (state === 'undetermined' || (state === 'denied' && now.canAskAgain === true))) ({ status } = await module.request())
  return permissionFrom(status)
}

/** The Reminders switch. Returns the permission answer when one was asked for. */
export async function setRemindersCore(
  on: boolean,
  deps: { ask: () => Promise<ReminderPermission>; save: (on: boolean) => Promise<void> },
): Promise<ReminderPermission | null> {
  const status = on ? await deps.ask() : null
  await deps.save(on)
  return status
}

export interface ReminderNotice {
  text: string
  /** settings: open the system Settings app. ask: show the system prompt. null: nothing the app can do. */
  action: 'settings' | 'ask' | null
}

/** What to say under the switch when reminders are on but cannot appear. `status` is null until checked. */
export function reminderNotice(
  enabled: boolean,
  status: ReminderPermission | null,
  os: 'ios' | 'android' = 'ios',
): ReminderNotice | null {
  if (!enabled || status == null || status === 'granted') return null
  if (status === 'denied') {
    return {
      text: `Notifications are turned off for FreeBulk in ${os === 'ios' ? 'iOS' : 'Android'} Settings, so reminders cannot appear yet. Allow them there and reminders start on their own.`,
      action: 'settings',
    }
  }
  if (status === 'undetermined') {
    return { text: 'FreeBulk has not asked to send notifications on this phone yet.', action: 'ask' }
  }
  return {
    text: 'This build of FreeBulk has no notifications, so reminders cannot appear. They need a development or release build.',
    action: null,
  }
}
