import { AppState, Platform } from 'react-native'
import { localDate } from '../data/date-utils'
import { currentGoal, db, loadPreferences, putSetting, setting } from '../data/repo'
import { onLogChanged } from '../data/events'
import { dayTotalsCore } from '../data/today-core'
import { resolvePermission, type ReminderPermission } from './permission-core'
import { advanceLedger, parseLedger, planReminders, reminderInputsCore } from './plan-core'

/**
 * Turns the reminder plan into local notifications on iOS and Android.
 * expo-notifications links Firebase Messaging on Android, but only its push
 * machinery: there is no google-services.json and no push token is ever
 * requested, so nothing here talks to Google. Only local, scheduled notifications
 * are used (no sound, no badge). On Android they go through one low-importance
 * silent channel and POST_NOTIFICATIONS (Android 13+) is asked in the same place as on iOS.
 *
 * Permission is asked in one place: when the user turns reminders on in Profile
 * (`reminderPermission(true)`). The planner never prompts, so nothing appears at
 * launch or after a log.
 */

const PREFIX = 'freebulk-reminder:'
/** Settings row: what was last scheduled and what has been delivered (plan-core `ReminderLedger`). */
const LEDGER_KEY = 'reminders.ledger'

/** Android 8+ needs a channel to post to, and Android 13+ shows the permission prompt only once one exists. */
const CHANNEL_ID = 'reminders'

async function load() {
  if (Platform.OS !== 'ios' && Platform.OS !== 'android') return null
  try {
    const N = await import('expo-notifications')
    if (Platform.OS === 'android') {
      await N.setNotificationChannelAsync(CHANNEL_ID, {
        name: 'Meal reminders',
        importance: N.AndroidImportance.LOW,
        sound: null,
        vibrationPattern: null,
        enableVibrate: false,
        showBadge: false,
      })
    }
    return N
  } catch {
    return null
  }
}

export type { ReminderPermission }

/** Where notification permission stands on this device. The rules are in permission-core (`resolvePermission`). */
export async function reminderPermission(ask = false): Promise<ReminderPermission> {
  const N = await load()
  return resolvePermission(
    N && {
      get: () => N.getPermissionsAsync(),
      request: () => N.requestPermissionsAsync({ ios: { allowAlert: true, allowSound: false, allowBadge: false } }),
    },
    ask,
  )
}

let handlerSet = false
let planning: Promise<unknown> = Promise.resolve()

/**
 * One plan at a time. A return to the app and a meal log can both ask: each cancels every reminder
 * and schedules its own, so two that overlap could end on the older plan and leave a reminder for
 * a slot that was just logged. Each run waits for the one before it; the last one asked is the last to run.
 */
export function syncReminders(now = Date.now()): Promise<number> {
  const run = planning.then(() => plan(now))
  planning = run.catch(() => undefined)
  return run
}

async function plan(now: number): Promise<number> {
  const N = await load()
  if (!N) return 0

  if (!handlerSet) {
    N.setNotificationHandler({
      handleNotification: async () => ({
        shouldShowBanner: true,
        shouldShowList: true,
        shouldPlaySound: false,
        shouldSetBadge: false,
      }),
    })
    handlerSet = true
  }

  const prefs = await loadPreferences()
  const h = await db()
  const inputs = await reminderInputsCore(h, now)
  const ledger = parseLedger(await setting(LEDGER_KEY))
  // What was planned last time and has since come due counts as sent, before this plan is made.
  const sent = advanceLedger(ledger, [], now).sent
  const goal = await currentGoal()
  const proteinLeft_g = goal ? goal.protein_g - (await dayTotalsCore(h, localDate(now))).protein_g : null
  const planned = planReminders({
    now,
    ...inputs,
    enabled: prefs.remindersEnabled,
    suppressNudges: prefs.suppressNudges,
    sent,
    proteinLeft_g,
  })

  // Replace, never accumulate: drop every FreeBulk reminder, then schedule the plan.
  const existing = await N.getAllScheduledNotificationsAsync()
  for (const r of existing) {
    if (r.identifier.startsWith(PREFIX)) await N.cancelScheduledNotificationAsync(r.identifier)
  }

  let scheduled: typeof planned = []
  if (planned.length > 0) {
    // Read only: the planner runs at launch and after logs, where a prompt has no context.
    if ((await reminderPermission()) === 'granted') {
      for (const r of planned) {
        await N.scheduleNotificationAsync({
          identifier: `${PREFIX}${r.id}`,
          content: { title: r.title, body: r.body, data: { url: 'freebulk://camera' } },
          trigger: {
            type: N.SchedulableTriggerInputTypes.DATE,
            date: r.fireAt,
            ...(Platform.OS === 'android' ? { channelId: CHANNEL_ID } : {}),
          },
        })
      }
      scheduled = planned
    }
  }
  // Only what the OS actually holds is remembered, so the caps and the back-off count real reminders.
  await putSetting(LEDGER_KEY, JSON.stringify(advanceLedger(ledger, scheduled, now)))
  return scheduled.length
}

/** Subscribe once at app start: replan after logs, preference changes, restores. */
export function startReminders(): () => void {
  if (Platform.OS !== 'ios' && Platform.OS !== 'android') return () => {}
  void syncReminders().catch(() => 0)
  const off = onLogChanged((c) => {
    if (c === 'meal' || c === 'preference' || c === 'restore' || c === 'reset') void syncReminders().catch(() => 0)
  })
  // Each return to the app rolls the plan forward (tomorrow's reminders, today's logged slots).
  const sub = AppState.addEventListener('change', (state) => {
    if (state === 'active') void syncReminders().catch(() => 0)
  })
  return () => {
    off()
    sub.remove()
  }
}
