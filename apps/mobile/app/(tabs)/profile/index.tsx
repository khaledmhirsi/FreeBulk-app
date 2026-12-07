import { router, useFocusEffect } from 'expo-router'
import { useCallback, useEffect, useRef, useState } from 'react'
import { Alert, Platform, StyleSheet, View } from 'react-native'
import type { Goal } from '@nutai/goals'
import type { ProviderId } from '@nutai/prompt'
import { exportAndShareBackup } from '../../../src/data/backup'
import { BACKUP_EXPORTED_KEY } from '../../../src/data/backup-core'
import { emitLogChanged, onLogChanged } from '../../../src/data/events'
import { setLogDay } from '../../../src/data/log-day'
import {
  currentGoal,
  currentPhase,
  db,
  loadPreferences,
  localDate,
  putSetting,
  setPreference,
  replanContext,
  setting,
  weightHistory,
} from '../../../src/data/repo'
import { named } from '../../../src/diagnostics/errors'
import { needsCore, notNowCore, visibleNeeds, type NeedItem } from '../../../src/features/profile/needs-core'
import { planStatus } from '../../../src/features/profile/plan-status-core'
import { bodyText, exportedText, heightText, onOff, trainingText } from '../../../src/features/profile/rows-core'
import { TRAINING_KEYS, trainingDayCore } from '../../../src/features/training'
import { connectHealth } from '../../../src/health/connect'
import { availability, healthCopy } from '../../../src/health/store'
import { CAN_SAVE, ensureSavePermission } from '../../../src/photos/gallery'
import { reminderPermission } from '../../../src/reminders/scheduler'
import { reminderNotice, setRemindersCore } from '../../../src/reminders/permission-core'
import { loadCredential } from '../../../src/inference/credentials'
import { deficitGuard } from '../../../src/onboarding/plan-core'
import { ageFrom } from '../../../src/onboarding/store'
import { useTheme } from '../../../src/theme/ThemeProvider'
import { layout, space } from '../../../src/theme/tokens'
import { AddMenu, ADD_MENU_CLEARANCE } from '../../../src/ui/AddMenu'
import { Button } from '../../../src/ui/Button'
import { HighlightCard, Metric } from '../../../src/ui/Card'
import { ListItem, ListRow, ListSection } from '../../../src/ui/List'
import { Notice } from '../../../src/ui/Notice'
import { ScrollScreen } from '../../../src/ui/ScrollScreen'
import { TabTitleRow } from '../../../src/ui/TabTitleRow'
import { Text } from '../../../src/ui/Text'
import { clearUndo, showUndo, UndoBar } from '../../../src/ui/UndoBar'
import { useLargeText } from '../../../src/ui/useLargeText'

const IOS = Platform.OS === 'ios'
const GOAL_LABEL: Record<Goal, string> = { gain: 'Build Muscle', lose: 'Lose Fat', maintain: 'Maintain' }

async function loadProfile() {
  const nowMs = Date.now()
  const today = localDate(nowMs)
  const h = await db()
  const [goal, phase, weights, ctx, prefs, scanOn, exported, training, needs] = await Promise.all([
    currentGoal(),
    currentPhase(),
    weightHistory(),
    replanContext(),
    loadPreferences(),
    // A keystore read can throw (Android, after a restore): the row reads Off and the rest still loads.
    setting('provider').then((p) =>
      !p || p === 'none' ? false : loadCredential(p as ProviderId).then((c) => c != null, () => false),
    ),
    setting(BACKUP_EXPORTED_KEY),
    trainingDayCore(h, today),
    // Read without asking: a build with no notifications never gets the reminders ask.
    Promise.all([availability(), reminderPermission().catch(() => null)]).then(([a, r]) =>
      needsCore(h, today, { healthAvailable: a === 'available', healthName: healthCopy?.name ?? '', canSavePhotos: CAN_SAVE, canRemind: r !== 'unavailable' }),
    ),
  ])
  const imperial = prefs.units === 'imperial'
  // The phase names the goal; an adapted row after it carries the same type.
  const goalType = phase?.goalType ?? goal?.goalType ?? null
  const guarded =
    deficitGuard({ ...ctx, nowMs, weightKg: weights[weights.length - 1]?.weightKg ?? 80 }) !== false
  const status = goalType
    ? planStatus({
        goal: goalType,
        plannedRateLbPerWeek: phase?.rateLbPerWeek ?? null,
        weights,
        // The same day index weightHistory() uses.
        today: Math.floor(Date.parse(`${today}T00:00:00Z`) / 86_400_000),
        guarded,
        imperial,
      })
    : null
  return {
    goal,
    goalType,
    status,
    needs,
    body:
      ctx.birthYear != null
        ? bodyText(ctx.heightCm, ageFrom(ctx, nowMs), imperial)
        : ctx.heightCm != null
          ? heightText(ctx.heightCm, imperial)
          : undefined,
    training: trainingText(training.weekdays, training.experience),
    scan: onOff(scanOn),
    health: onOff(prefs.healthSync),
    reminders: onOff(prefs.remindersEnabled && !prefs.suppressNudges),
    targets: goal?.adaptive ? 'Adjusting weekly' : 'Fixed',
    display: imperial ? 'Imperial' : 'Metric',
    data: exportedText(exported ? Number(exported) : null, nowMs),
  }
}

type Profile = Awaited<ReturnType<typeof loadProfile>>

/**
 * Profile: the plan and whether it is on track, then what needs you, then one row per page, each
 * showing its live value. Every setting lives on exactly one page.
 *
 * What is not here, on purpose: no referral bounty, no paid tier or crown, no Logout or Delete
 * Account (there is no account and no server; Your Data's erase says exactly what it clears),
 * no Follow Us. A settings screen is not a marketing surface.
 */
export default function ProfileTab() {
  const theme = useTheme()
  const large = useLargeText()
  const [state, setState] = useState<Profile | null>(null)
  const [error, setError] = useState<unknown>(null)
  const [expanded, setExpanded] = useState(false)
  const [busy, setBusy] = useState(false)
  // Reloads can overlap (focus and a goal change): only the newest may write state.
  const latest = useRef(0)

  const load = useCallback(() => {
    let alive = true
    const mine = ++latest.current
    loadProfile().then(
      (p) => {
        if (!alive || mine !== latest.current) return
        setState(p)
        setError(null)
      },
      (e: unknown) => {
        if (alive && mine === latest.current) setError(e)
      },
    )
    return () => {
      alive = false
    }
  }, [])
  useFocusEffect(
    useCallback(() => {
      // Nothing here logs to a past day: a log from this tab goes to today.
      setLogDay(null)
      return load()
    }, [load]),
  )
  // Start a New Phase's Undo, Use These and the weekly adapt write while this screen already has focus.
  useEffect(() => onLogChanged(() => void load()), [load])
  // Leaving the page, for a tab or a screen on top, clears its toast.
  useFocusEffect(useCallback(() => clearUndo, []))

  const go = (href: string) => () => router.push(href as never)

  const notNow = (item: NeedItem) => {
    void (async () => {
      try {
        await notNowCore(await db(), item.key)
      } catch (e) {
        Alert.alert('Couldn’t Save', named('NOT-NOW', 'Try again.', e))
      }
      load()
    })()
  }

  const act = (item: NeedItem) => {
    if (busy) return
    setBusy(true)
    void (async () => {
      try {
        if (item.id === 'backup') {
          const res = await exportAndShareBackup()
          if (!res.shared) Alert.alert('Exported', `Saved to ${res.name}. Sharing is unavailable on this device.`)
        } else if (item.id === 'reminders') {
          // Ask first; a refusal saves nothing, unlike the Reminders page, which keeps the switch on and explains.
          let granted = false
          const result = await setRemindersCore(true, {
            ask: async () => {
              const status = await reminderPermission(true)
              granted = status === 'granted'
              return status
            },
            save: async (v) => {
              if (granted) await setPreference('remindersEnabled', v)
            },
          })
          if (!granted)
            Alert.alert(
              'Not Turned On',
              result === 'unavailable'
                ? (reminderNotice(true, result)?.text ?? '')
                : 'Notifications are off for FreeBulk. Allow them in Settings, then try again.',
            )
        } else if (item.id === 'health') {
          const res = await connectHealth()
          if (healthCopy) {
            const { title, message } = healthCopy.connectResult(res)
            Alert.alert(title, res.error ? `${message}\n\n${res.error}` : message)
          }
        } else if (item.id === 'scanPhotos') {
          if (await ensureSavePermission()) await setPreference('autoSavePhotos', true)
          else Alert.alert('Not Turned On', 'FreeBulk is not allowed to add photos. Allow it in Settings.')
        } else if (item.days) {
          const before = await setting(TRAINING_KEYS.weekdays)
          await putSetting(TRAINING_KEYS.weekdays, item.days.join(','))
          emitLogChanged('preference')
          showUndo('Training days set', async () => {
            await putSetting(TRAINING_KEYS.weekdays, before)
            emitLogChanged('preference')
          })
        }
      } catch (e) {
        Alert.alert(
          item.id === 'backup' ? 'Export Failed' : 'Couldn’t Save',
          item.id === 'backup'
            ? named('BACKUP-EXPORT', 'Could not write the backup file. Try again.', e)
            : named('DAYS-SAVE', 'Your training days were not changed. Try again.', e),
        )
      } finally {
        setBusy(false)
        load()
      }
    })()
  }

  const goal = state?.goal ?? null
  const protein = goal ? Math.round(goal.protein_g).toLocaleString() : '–'
  const kcal = goal ? Math.round(goal.targetKcal).toLocaleString() : '–'
  const goalText = state?.goalType ? GOAL_LABEL[state.goalType] : '–'
  const needs = state ? visibleNeeds(state.needs, expanded) : null

  return (
    <>
      {/* Reversed, so the title row is pinned on top while the scroll view stays the screen's first native view. */}
      <View style={styles.screen}>
        <ScrollScreen contentContainerStyle={styles.content}>
          {!state && error ? (
            <Notice title="Couldn’t Load Your Profile">{named('PROFILE-LOAD', 'Close FreeBulk and open it again.', error)}</Notice>
          ) : state ? (
            <>
              <HighlightCard area="protein" icon="target" title="Your Plan">
                <View
                  accessible
                  accessibilityLabel={`${goalText}. Protein ${protein} grams a day. Calories ${kcal} kilocalories a day.`}
                  style={styles.plan}
                >
                  <Text variant="headline">{goalText}</Text>
                  <View style={[styles.numbers, large && styles.numbersLarge]}>
                    <View>
                      <Metric value={protein} unit="g" color={theme.protein} />
                      <Text variant="footnote" tone="secondary">
                        Protein a day
                      </Text>
                    </View>
                    <View>
                      <Metric value={kcal} unit="kcal" />
                      <Text variant="footnote" tone="secondary">
                        Calories a day
                      </Text>
                    </View>
                  </View>
                </View>
                <View style={styles.statusRow}>
                  <Text variant="headline" style={styles.status}>
                    {state.status?.line ?? ''}
                  </Text>
                  <Button title="Change Goal" variant="secondary" onPress={go('/change-goal')} />
                </View>
                {state.status ? (
                  <Text variant="footnote" tone="secondary">
                    {state.status.caption}
                  </Text>
                ) : null}
              </HighlightCard>

              {needs && needs.shown.length > 0 ? (
                <ListSection title="Needs You" inset={false} style={styles.section}>
                  {needs.shown.map((item) => (
                    <ListItem key={item.key}>
                      <Text variant="headline">{item.title}</Text>
                      <Text variant="footnote" tone="secondary">
                        {item.detail}
                      </Text>
                      <View style={styles.needActions}>
                        <Button title={item.action} variant="secondary" disabled={busy} onPress={() => act(item)} />
                        <Button title="Not Now" variant="plain" onPress={() => notNow(item)} />
                      </View>
                    </ListItem>
                  ))}
                  {needs.more > 0 ? <ListRow title={`and ${needs.more} more`} onPress={() => setExpanded(true)} /> : null}
                </ListSection>
              ) : null}

              <ListSection title="You" inset={false} style={styles.section}>
                <ListRow title="Body" icon="person" iconColor={theme.body} {...(state.body ? { value: state.body } : {})} onPress={go('/profile/body')} />
                <ListRow title="Training" icon="dumbbell" iconColor={theme.activity} value={state.training} onPress={go('/profile/training')} />
              </ListSection>

              <ListSection title="Connections" inset={false} style={styles.section}>
                <ListRow title="Photo Scan" icon="camera" iconColor={theme.nutrition} value={state.scan} onPress={go('/profile/photo-scan')} />
                {/* No Health on this platform: the page would be blank. */}
                {healthCopy ? (
                  <ListRow title={healthCopy.name} icon="health" iconColor={theme.body} value={state.health} onPress={go('/profile/health')} />
                ) : null}
                <ListRow title="Reminders" icon="clock" iconColor={theme.indigo} value={state.reminders} onPress={go('/profile/reminders')} />
              </ListSection>

              <ListSection title="Settings" inset={false} style={styles.section}>
                <ListRow title="Targets and Rules" icon="target" iconColor={theme.protein} value={state.targets} onPress={go('/profile/plan')} />
                <ListRow title="Display" icon="grid" iconColor={theme.neutral} value={state.display} onPress={go('/profile/display')} />
                <ListRow title="Your Data" icon="lock" iconColor={theme.goal} value={state.data} onPress={go('/profile/data')} />
              </ListSection>

              <ListSection inset={false} style={styles.section}>
                <ListRow title="Help and Privacy" icon="help" iconColor={theme.neutral} onPress={go('/profile/help')} />
              </ListSection>
            </>
          ) : null}
        </ScrollScreen>
        <TabTitleRow title="Profile" trailing={<AddMenu inTitleRow />} />
      </View>
      {/* Android's "+" is the FAB; on iOS it sits in the title row. After the page, so it paints above it. */}
      {IOS ? null : <AddMenu />}
      <UndoBar aboveTabBar />
    </>
  )
}

const styles = StyleSheet.create({
  screen: { flex: 1, flexDirection: 'column-reverse' },
  content: { paddingHorizontal: layout.screen, paddingTop: layout.top, paddingBottom: layout.screen + ADD_MENU_CLEARANCE },
  plan: { gap: 8 },
  numbers: { flexDirection: 'row', flexWrap: 'wrap', columnGap: 32, rowGap: 8 },
  // At accessibility sizes the two numbers stack instead of squeezing each other.
  numbersLarge: { flexDirection: 'column' },
  statusRow: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: space.sm, marginTop: space.md },
  status: { flex: 1, minWidth: 160 },
  needActions: { flexDirection: 'row', alignItems: 'center', gap: space.sm, marginTop: space.sm },
  section: { marginTop: layout.sectionGap },
})
