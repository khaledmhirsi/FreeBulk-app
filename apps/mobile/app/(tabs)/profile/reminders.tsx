import { useFocusEffect } from 'expo-router'
import { useCallback, useEffect, useState } from 'react'
import { AppState, Linking, Platform } from 'react-native'
import { usePreferences } from '../../../src/hooks/usePreferences'
import { reminderNotice, setRemindersCore, type ReminderPermission } from '../../../src/reminders/permission-core'
import { DAILY_CAP } from '../../../src/reminders/plan-core'
import { reminderPermission, syncReminders } from '../../../src/reminders/scheduler'
import { useTheme } from '../../../src/theme/ThemeProvider'
import { Form, FormButton, FormNote, FormSection, FormToggle } from '../../../src/ui/Form'

const IOS = Platform.OS === 'ios'

/** Reminders: the coach switch that pauses nudges, then the one nudge FreeBulk sends. */
export default function RemindersSettings() {
  const theme = useTheme()
  const { prefs, set } = usePreferences()
  // null until checked: the reminder note must not flash before the answer is known.
  const [notif, setNotif] = useState<ReminderPermission | null>(null)

  // The reminder permission changes outside the app, with no signal: read on every focus.
  useFocusEffect(
    useCallback(() => {
      let alive = true
      void reminderPermission().then((perm) => {
        if (alive) setNotif(perm)
      })
      return () => {
        alive = false
      }
    }, []),
  )

  // Coming back from iOS Settings is not a focus change: recheck when the app returns.
  useEffect(() => {
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') void reminderPermission().then(setNotif)
    })
    return () => sub.remove()
  }, [])

  // The switch is the one place the prompt is shown; the order (ask, then save) is setRemindersCore's.
  function onRemindersToggle(on: boolean) {
    void setRemindersCore(on, {
      ask: () => reminderPermission(true),
      save: (v) => set('remindersEnabled', v),
    }).then((status) => {
      if (status) setNotif(status)
    })
  }

  // For a phone where reminders are already on but the prompt was never shown: nothing to save, only to ask.
  function allowNotifications() {
    void reminderPermission(true)
      .then((status) => {
        setNotif(status)
        if (status === 'granted') void syncReminders().catch(() => 0)
      })
      // A failed prompt leaves the toggle and the note as they were; nothing was saved.
      .catch(() => undefined)
  }

  const notice = reminderNotice(!!prefs?.remindersEnabled, notif, IOS ? 'ios' : 'android')

  return (
    <Form>
      {/* Reminders are the only nudge FreeBulk sends; this switch pauses them. */}
      {prefs ? (
        <FormSection
          title="Guidance"
          footer="Turns FreeBulk's reminders off so the plan you follow is the only one you hear from. Your targets and your log do not change."
        >
          <FormToggle
            label="Working with a Coach or Dietitian"
            icon="handshake"
            iconColor={theme.neutral}
            value={prefs.suppressNudges}
            onValueChange={(v) => void set('suppressNudges', v)}
          />
        </FormSection>
      ) : null}

      {prefs ? (
        <FormSection
          title="Reminders"
          footer={`Reminders are learned from when you usually log: at most ${DAILY_CAP} a day, never before 07:00 or after 22:00, fewer if you ignore them.`}
        >
          <FormToggle
            label="Reminders"
            subtitle={
              prefs.suppressNudges ? 'Paused while you work with a coach or dietitian' : `A nudge to log, at most ${DAILY_CAP} a day`
            }
            value={prefs.remindersEnabled}
            onValueChange={onRemindersToggle}
          />
          {/* An array, not a fragment: each row must be its own child of the section. */}
          {notice
            ? [
                <FormNote key="why">{notice.text}</FormNote>,
                notice.action === 'settings' ? (
                  <FormButton key="fix" label="Open Settings" onPress={() => void Linking.openSettings()} />
                ) : notice.action === 'ask' ? (
                  <FormButton key="fix" label="Allow Notifications" onPress={allowNotifications} />
                ) : null,
              ]
            : null}
        </FormSection>
      ) : null}
    </Form>
  )
}
