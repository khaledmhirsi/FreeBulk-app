import { router, Stack, useLocalSearchParams } from 'expo-router'
import { useEffect, useRef, useState, type RefObject } from 'react'
import {
  AccessibilityInfo,
  Alert,
  AppState,
  Keyboard,
  Platform,
  Pressable,
  StyleSheet,
  TextInput,
  View,
  type KeyboardEvent,
  type ScrollView,
} from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { localDate } from '../src/data/date-utils'
import { named } from '../src/diagnostics/errors'
import {
  cleanName,
  DEFAULT_SESSION_NAME,
  discardDraft,
  draftFromSession,
  editDraft,
  elapsedMinutes,
  formatVolume,
  formatWeight,
  getDraft,
  lastSessionNamed,
  lastSetsFor,
  lastTimeLine,
  MINUTES_MAX,
  newDraft,
  savedExercises,
  saveWorkout,
  SESSION_NAMES,
  sessionLine,
  sessionSummary,
  equipmentOf,
  liftingSessions,
  muscleHistory,
  REGION_NAMES,
  SetEditor,
  startDraft,
  useMuscleSettings,
  useWorkoutDraft,
  withoutSet,
  withSavedSet,
  withSet,
  workoutDetail,
  type WorkoutDraft,
  type WorkoutSet,
} from '../src/features/workouts'
import { BodyMap, TAG_STRIP } from '../src/features/workouts/BodyMap'
import { beats, effectiveByDay, finishFill, milestoneLine, sessionSteps, topSet } from '../src/features/workouts/muscle-map-core'
import { REGIONS, type Region } from '../src/features/workouts/muscles'
import { usePreferences } from '../src/hooks/usePreferences'
import { areaSoft } from '../src/theme/area'
import { stepFill } from '../src/theme/muscle'
import { useTheme } from '../src/theme/ThemeProvider'
import { MIN_TAP_TARGET } from '../src/theme/tokens'
import { BigButton } from '../src/ui/BigButton'
import { Button } from '../src/ui/Button'
import { CARD_RADIUS } from '../src/ui/Card'
import { ChunkyButton } from '../src/ui/ChunkyButton'
import { haptics } from '../src/ui/haptics'
import { Icon } from '../src/ui/Icon'
import { LIST_INSET } from '../src/ui/List'
import { Notice } from '../src/ui/Notice'
import { ScrollScreen } from '../src/ui/ScrollScreen'
import { Text } from '../src/ui/Text'
import { typeScale } from '../src/ui/typography'
import { showUndo } from '../src/ui/UndoBar'
import { closeModal } from '../src/ui/useCloseModal'
import { useLargeText } from '../src/ui/useLargeText'

const FIGURE = 96
const FINISH_FIGURE = 286
const UNFILLED = {}
const IOS = Platform.OS === 'ios'
const clock = (ms: number) => new Date(ms).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
const reps = (n: number) => `${n.toLocaleString()} ${n === 1 ? 'rep' : 'reps'}`
const setName = (index: number) => `Set ${(index + 1).toLocaleString()}`

/**
 * How much of this screen the keyboard covers, so the dock can sit on top of it: the measure
 * Describe Meal uses (app/describe.tsx), without its page-sheet cushion. `floor` is a view pinned
 * to the screen's bottom edge; on Android the window may already have resized itself.
 */
function useKeyboardOverlap(floor: RefObject<View | null>): number {
  const [overlap, setOverlap] = useState(0)
  useEffect(() => {
    const onFrame = (e: KeyboardEvent) => {
      floor.current?.measureInWindow((_x, y) => {
        Keyboard.scheduleLayoutAnimation(e)
        setOverlap(Math.max(0, y + 1 - e.endCoordinates.screenY))
      })
    }
    const subs = IOS
      ? [Keyboard.addListener('keyboardWillChangeFrame', onFrame)]
      : [Keyboard.addListener('keyboardDidShow', onFrame), Keyboard.addListener('keyboardDidHide', () => setOverlap(0))]
    return () => subs.forEach((s) => s.remove())
  }, [floor])
  return overlap
}

/** The time, refreshed as each minute of the workout completes and on return to the app. */
function useWorkoutClock(startedAt: number | undefined): number {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (startedAt == null) return
    let timer: ReturnType<typeof setTimeout>
    const tick = () => {
      const t = Date.now()
      setNow(t)
      timer = setTimeout(tick, 60_000 - (Math.max(0, t - startedAt) % 60_000) + 50)
    }
    tick()
    const sub = AppState.addEventListener('change', (s) => {
      if (s === 'active') setNow(Date.now())
    })
    return () => {
      clearTimeout(timer)
      sub.remove()
    }
  }, [startedAt])
  return now
}

/** Last time's sets for each exercise on screen, by lower-case name. Read once per exercise. */
function useLastSets(names: readonly string[]): ReadonlyMap<string, WorkoutSet[]> {
  const [known, setKnown] = useState<ReadonlyMap<string, WorkoutSet[]>>(new Map())
  const key = [...new Set(names.map((n) => n.toLowerCase()))].join('\n')
  useEffect(() => {
    const missing = (key ? key.split('\n') : []).filter((n) => !known.has(n))
    if (missing.length === 0) return
    let alive = true
    void Promise.all(missing.map(async (n) => [n, await lastSetsFor(n).catch(() => [])] as const)).then((found) => {
      if (alive) setKnown((m) => new Map([...m, ...found]))
    })
    return () => {
      alive = false
    }
  }, [key, known])
  return known
}

/** What the Finish screen shows, worked out once when the workout is saved. */
interface Finished {
  name: string
  fill: { regions: Region[]; slow: boolean; key: number }
  stats: string[]
  bests: string[]
  milestone: string | null
}

/** The undo for the saved workout, shown once however the Finish screen is left. */
function showLogged(logged: RefObject<string | null>): void {
  if (logged.current === null) return
  showUndo(`Logged ${logged.current}`)
  logged.current = null
}

/**
 * The workout in progress: its name, the time since it started, and each exercise with its sets.
 * A set is entered on the barbell card and counts once Save Set is pressed. Finish Workout asks
 * for the length, shows the totals and saves it to today, then the Finish screen fills the muscles it trained.
 *
 * `repeat` (a workout's id) starts from that session's exercises and sets, none of them saved yet.
 * The workout lives in the draft store, so leaving this screen or the app loses nothing.
 */
export default function Workout() {
  const theme = useTheme()
  const insets = useSafeAreaInsets()
  const large = useLargeText()
  const { prefs } = usePreferences()
  const { repeat } = useLocalSearchParams<{ repeat?: string }>()
  const draft = useWorkoutDraft()
  const lastTime = useLastSets(draft?.exercises.map((e) => e.name) ?? [])
  const now = useWorkoutClock(draft?.startedAt)
  const { custom: customMuscles } = useMuscleSettings()
  const [flash, setFlash] = useState<{ regions: Region[]; key: number }>({ regions: [], key: 0 })

  const scroll = useRef<ScrollView>(null)
  const floor = useRef<View>(null)
  const overlap = useKeyboardOverlap(floor)
  const [dockHeight, setDockHeight] = useState(0)
  const [customName, setCustomName] = useState(false)
  const [finishing, setFinishing] = useState(false)
  const [minutesText, setMinutesText] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const sent = useRef(false)
  const [finished, setFinished] = useState<Finished | null>(null)
  const logged = useRef<string | null>(null)
  // Done, the back button and an edge swipe all leave through here.
  useEffect(() => () => showLogged(logged), [])

  // Once per visit: resume the workout in progress, or start one. A workout nobody added an
  // exercise to is not worth resuming, so it is started again.
  const ready = useRef(false)
  useEffect(() => {
    if (draft === undefined || ready.current) return
    if (draft && draft.exercises.length > 0) {
      ready.current = true
      return
    }
    let alive = true
    void (async () => {
      const id = Number(repeat)
      const session = repeat && Number.isInteger(id) ? await workoutDetail(id).catch(() => null) : null
      const next =
        session && session.exercises.length > 0
          ? draftFromSession(session, Date.now())
          : newDraft((await lastSessionNamed().catch(() => null))?.name ?? DEFAULT_SESSION_NAME, Date.now())
      if (!alive) return
      ready.current = true
      startDraft(next)
    })()
    return () => {
      alive = false
    }
  }, [draft, repeat])

  // Leaving with nothing added leaves no workout behind.
  useEffect(
    () => () => {
      if (getDraft()?.exercises.length === 0) discardDraft()
    },
    [],
  )

  // New exercises are added at the bottom, the first one with its editor open: bring that one to the top.
  // Not on arrival: a resumed workout opens at its top.
  const exerciseCount = draft?.exercises.length
  const seen = useRef(exerciseCount)
  const cardY = useRef<number[]>([])
  const size = useRef({ content: 0, view: 0 })
  useEffect(() => {
    if (exerciseCount != null && seen.current != null && exerciseCount > seen.current) {
      const first = seen.current
      setTimeout(() => {
        const y = cardY.current[first]
        if (y == null) {
          scroll.current?.scrollToEnd({ animated: true })
          return
        }
        // shortcut: iOS's transparent bar is taken as the status bar plus 44 pt; measure the adjusted inset if a card lands under it.
        const top = IOS ? insets.top + 44 + 8 : 8
        const max = Math.max(0, size.current.content - size.current.view)
        scroll.current?.scrollTo({ y: Math.min(Math.max(0, y - top), max), animated: true })
      }, 250)
    }
    seen.current = exerciseCount
  }, [exerciseCount, insets.top])

  if (finished)
    return (
      <Finish
        result={finished}
        onDone={() => {
          showLogged(logged)
          router.dismissTo('/workouts')
        }}
      />
    )
  if (!draft || !prefs) return <View style={[styles.fill, { backgroundColor: theme.bg }]} />

  const units = prefs.units
  const done = savedExercises(draft)
  const summary = sessionSummary(done)
  const volume = formatVolume(summary.volumeKg, units)
  const waiting = draft.exercises.reduce((a, e) => a + e.sets.filter((s) => !s.saved).length, 0)
  const preset = !customName && (SESSION_NAMES as readonly string[]).includes(draft.name)
  const custom = customName || (!preset && draft.name !== DEFAULT_SESSION_NAME)
  const minutes = Number(minutesText)
  const minutesValid = /^\d+$/.test(minutesText) && minutes >= 1 && minutes <= MINUTES_MAX
  const elapsed = elapsedMinutes(draft.startedAt, now)
  const steps = sessionSteps(done, customMuscles)

  const rename = (name: string) => editDraft((d) => ({ ...d, name }))
  const toggle = (exercise: number, set: number) =>
    editDraft((d) => ({ ...d, open: d.open?.exercise === exercise && d.open.set === set ? null : { exercise, set } }))

  const openFinish = () => {
    Keyboard.dismiss()
    setMinutesText(String(Math.min(MINUTES_MAX, Math.max(1, elapsedMinutes(draft.startedAt, Date.now())))))
    setError(null)
    setFinishing(true)
  }

  async function save(d: WorkoutDraft) {
    if (!minutesValid || sent.current) return
    sent.current = true
    setSaving(true)
    const at = Date.now()
    const today = localDate(at)
    const exercises = savedExercises(d)
    // Read before the write, so this workout is not counted twice, and so nothing is awaited between the write
    // and the Finish screen. The Finish screen does without either read if it fails.
    const [before, earlier] = await Promise.all([muscleHistory(today).catch(() => null), liftingSessions().catch(() => null)])
    try {
      // Today, as every workout logged from the exercise screens is.
      await saveWorkout({ name: d.name, minutes, exercises, at })
    } catch (e) {
      const message = named('WORKOUT-SAVE', 'Couldn’t save this workout. Nothing was logged. Try again.', e)
      sent.current = false
      setSaving(false)
      setError(message)
      AccessibilityInfo.announceForAccessibility(message)
      return
    }
    // Saved: no draft may outlive this point, or a kill on the Finish screen could resume and save it again.
    discardDraft()
    logged.current = d.name
    try {
      const todayBefore = effectiveByDay(before?.days.filter((x) => x.date === today) ?? [], customMuscles).get(today) ?? {}
      const thisWorkout = effectiveByDay(exercises.map((e) => ({ date: today, exercise: e.name, sets: e.sets.length })), customMuscles).get(today) ?? {}
      // Counted with this workout: one more session, and today is the first day if there was none before.
      const firstDate = earlier?.firstDate && earlier.firstDate < today ? earlier.firstDate : today
      const milestone = earlier ? milestoneLine(earlier.count + 1, firstDate) : null
      const bests = exercises.flatMap((e) => {
        const best = topSet(e.sets.filter((s) => beats(s, topSet(lastTime.get(e.name.toLowerCase()) ?? []))))
        return best ? [`Best ${e.name} ${formatWeight(best.weightKg, units)} × ${best.reps.toLocaleString()}`] : []
      })
      haptics.success()
      setFinished({
        name: d.name,
        fill: { regions: finishFill(todayBefore, thisWorkout), slow: milestone !== null, key: 1 },
        stats: [`Sets ${summary.sets.toLocaleString()}`, ...(volume ? [`Volume ${volume}`] : []), `${minutes.toLocaleString()} min`],
        bests,
        milestone,
      })
    } catch {
      // The workout is saved and its draft gone: without a Finish screen, the page would be blank. Go back with its toast.
      showLogged(logged)
      router.dismissTo('/workouts')
    }
  }

  const discard = () =>
    Alert.alert('Discard this workout?', 'Its sets are not saved anywhere else.', [
      { text: 'Keep Workout', style: 'cancel' },
      {
        text: 'Discard Workout',
        style: 'destructive',
        onPress: () => {
          discardDraft()
          closeModal()
        },
      },
    ])

  const chip = (label: string, selected: boolean, onPress: () => void) => (
    <Pressable
      key={label}
      onPress={onPress}
      accessibilityRole="radio"
      accessibilityLabel={label}
      accessibilityState={{ selected }}
      android_ripple={{ color: theme.border as string }}
      style={({ pressed }) => [styles.chip, { backgroundColor: selected ? theme.tint : theme.bgElevated }, IOS && pressed ? styles.pressed : null]}
    >
      <Text variant="callout" weight="600" color={selected ? theme.onTint : theme.text}>
        {label}
      </Text>
    </Pressable>
  )

  return (
    <>
      <Stack.Screen options={{ title: draft.name }} />
      {/* On drag, not interactive: the dock follows the keyboard's frame only when it is done moving. */}
      <ScrollScreen
        ref={scroll}
        keyboardDismissMode="on-drag"
        contentContainerStyle={[styles.content, { paddingBottom: dockHeight + overlap + 24 }]}
        onLayout={(e) => {
          size.current.view = e.nativeEvent.layout.height
        }}
        onContentSizeChange={(_w, h) => {
          size.current.content = h
        }}
      >
        {/* Display only: BodyMap's 32 pt tag strip is pulled up out of the way. */}
        <View pointerEvents="none" style={styles.figure}>
          <BodyMap height={FIGURE} steps={steps} flash={flash} accessibilityLabel="Body map. Colour shows the sets saved in this workout for each muscle." />
        </View>
        <View style={styles.chips} accessibilityRole="radiogroup" accessibilityLabel="Workout name">
          {SESSION_NAMES.map((name) =>
            chip(name, preset && draft.name === name, () => {
              haptics.selection()
              setCustomName(false)
              rename(name)
            }),
          )}
          {chip('Custom', custom, () => {
            haptics.selection()
            setCustomName(true)
          })}
        </View>
        {custom ? (
          <View style={[styles.field, { backgroundColor: theme.bgElevated }]}>
            <TextInput
              defaultValue={preset || draft.name === DEFAULT_SESSION_NAME ? '' : draft.name}
              onChangeText={(text) => rename(cleanName(text) || DEFAULT_SESSION_NAME)}
              placeholder="Workout Name"
              placeholderTextColor={theme.textFaint}
              autoFocus={customName}
              autoCapitalize="words"
              returnKeyType="done"
              maxLength={40}
              accessibilityLabel="Workout name"
              style={[typeScale.body, styles.nameInput, { color: theme.text }]}
            />
          </View>
        ) : null}

        <Text variant="footnote" tone="secondary" tabular style={styles.started}>
          {`Started ${clock(draft.startedAt)} · ${elapsed.toLocaleString()} min`}
        </Text>

        {draft.exercises.length === 0 ? (
          <Text variant="body" tone="secondary" style={styles.empty}>
            Add an exercise, then enter each set on the barbell.
          </Text>
        ) : null}

        {draft.exercises.map((exercise, ei) => {
          const last = lastTime.get(exercise.name.toLowerCase()) ?? []
          const lastLine = lastTimeLine(last, units)
          const lastTop = topSet(last)
          return (
            <View
              key={`${ei}-${exercise.name}`}
              onLayout={(e) => {
                cardY.current[ei] = e.nativeEvent.layout.y
              }}
              style={[styles.card, { backgroundColor: areaSoft(theme, 'training') }]}
            >
              <Text variant="headline" accessibilityRole="header">
                {exercise.name}
              </Text>
              {lastLine ? (
                <Text variant="footnote" tone="secondary" tabular>
                  {lastLine}
                </Text>
              ) : null}

              <View style={styles.sets}>
                {exercise.sets.map((set, si) => {
                  const open = draft.open?.exercise === ei && draft.open.set === si
                  const weight = formatWeight(set.weightKg, units)
                  const tone = set.saved ? 'primary' : 'secondary'
                  const best = set.saved && beats(set, lastTop)
                  return (
                    <View key={si} style={si > 0 ? [styles.divided, { borderTopColor: theme.border }] : null}>
                      <Pressable
                        onPress={() => toggle(ei, si)}
                        accessibilityRole="button"
                        accessibilityLabel={`${setName(si)}, ${weight}, ${reps(set.reps)}, ${set.saved ? 'saved' : 'not saved yet'}${best ? ', best set' : ''}`}
                        accessibilityHint={open ? 'Closes the set editor' : 'Opens the set editor'}
                        accessibilityState={{ expanded: open }}
                        android_ripple={{ color: theme.border as string }}
                        style={({ pressed }) => [styles.setRow, large ? styles.setRowLarge : null, IOS && pressed ? styles.pressed : null]}
                      >
                        <View style={[styles.setTitleRow, large ? null : styles.setTitle]}>
                          <Text variant="body" tone={tone}>
                            {setName(si)}
                          </Text>
                          {best ? (
                            <View style={[styles.best, { borderColor: theme.border }]}>
                              <Text variant="caption1" weight="600" tone="secondary">
                                Best
                              </Text>
                            </View>
                          ) : null}
                        </View>
                        <View style={styles.setValues}>
                          <Text variant="body" tone={tone} rounded tabular weight="600">
                            {weight}
                          </Text>
                          <Text variant="body" tone={tone} rounded tabular style={styles.setReps}>
                            {reps(set.reps)}
                          </Text>
                          {/* The check keeps its place before it is earned, so the columns never shift. */}
                          <View style={styles.check}>{set.saved ? <Icon name="check" size={17} color={theme.text} weight="semibold" /> : null}</View>
                        </View>
                      </Pressable>
                      {open ? (
                        <SetEditor
                          key={`${ei}-${si}`}
                          title={`${exercise.name}, ${setName(si)}`}
                          set={set}
                          equipment={equipmentOf(exercise.name)}
                          units={units}
                          onSave={(value) => {
                            const next = withSavedSet(draft, ei, si, value)
                            const after = sessionSteps(savedExercises(next), customMuscles)
                            const raised = REGIONS.filter((r) => after[r] > steps[r])
                            if (raised.length > 0) setFlash((f) => ({ regions: raised, key: f.key + 1 }))
                            // A set that already carried Best does not celebrate again when it is re-saved.
                            if (beats(value, lastTop) && !best) haptics.success()
                            else haptics.selection()
                            editDraft((d) => withSavedSet(d, ei, si, value))
                          }}
                          onDelete={() => editDraft((d) => withoutSet(d, ei, si))}
                        />
                      ) : null}
                    </View>
                  )
                })}
              </View>

              <Button title="Add Set" icon="add" variant="plain" size="small" onPress={() => editDraft((d) => withSet(d, ei, last))} style={styles.addSet} />
            </View>
          )
        })}

        <Button title="Add Exercise" icon="add" variant="secondary" block onPress={() => router.push('/workout-exercise' as never)} />
        <Button title="Discard Workout" variant="destructive" onPress={discard} style={styles.discard} />
      </ScrollScreen>

      <View ref={floor} collapsable={false} pointerEvents="none" style={styles.floor} />
      <View
        style={[
          styles.dock,
          { backgroundColor: theme.bg, borderTopColor: theme.border, bottom: overlap, paddingBottom: overlap > 0 ? 12 : Math.max(insets.bottom, 12) },
        ]}
        onLayout={(e) => setDockHeight(e.nativeEvent.layout.height)}
      >
        {finishing ? (
          <>
            {error ? (
              <Notice tone="neutral" title="Not Saved">
                {error}
              </Notice>
            ) : null}
            <View style={[styles.field, styles.minutes, { backgroundColor: theme.bgElevated }]}>
              <Text variant="body" style={styles.fill}>
                Duration
              </Text>
              <TextInput
                value={minutesText}
                onChangeText={setMinutesText}
                keyboardType="number-pad"
                selectTextOnFocus
                maxLength={3}
                accessibilityLabel="Duration in minutes"
                style={[typeScale.body, styles.minutesInput, { color: theme.text }]}
              />
              <Text variant="body" tone="secondary">
                min
              </Text>
            </View>
            <Text variant="footnote" tone="secondary" tabular style={styles.totals}>
              {minutesValid
                ? `${sessionLine({ durationMin: null, exercises: summary.exercises, sets: summary.sets })}${volume ? ` · ${volume} lifted` : ''}${
                    waiting > 0 ? `. ${waiting.toLocaleString()} ${waiting === 1 ? 'set is' : 'sets are'} not saved and will be left out.` : ''
                  }`
                : `Enter 1 to ${MINUTES_MAX.toLocaleString()} minutes.`}
            </Text>
            <BigButton title={saving ? 'Saving…' : 'Save Workout'} area="training" disabled={!minutesValid || saving || summary.sets === 0} onPress={() => void save(draft)} />
            <Button title="Keep Going" variant="plain" disabled={saving} onPress={() => setFinishing(false)} />
          </>
        ) : (
          <BigButton title="Finish Workout" area="training" disabled={summary.sets === 0} onPress={openFinish} />
        )}
      </View>
    </>
  )
}

/** After Save Workout: the muscles this workout trained fill in, then its numbers, its Best lifts and any milestone. */
function Finish({ result, onDone }: { result: Finished; onDone: () => void }) {
  const theme = useTheme()
  const insets = useSafeAreaInsets()
  const { regions } = result.fill
  return (
    <>
      <Stack.Screen options={{ title: result.name }} />
      <ScrollScreen contentContainerStyle={[styles.content, { paddingBottom: Math.max(insets.bottom, 16) + 16 }]}>
        <View pointerEvents="none" style={styles.figure}>
          <BodyMap
            height={FINISH_FIGURE}
            steps={UNFILLED}
            fill={result.fill}
            accessibilityLabel={
              regions.length > 0 ? `Body map. Trained in this workout: ${regions.map((r) => REGION_NAMES[r]).join(', ')}.` : 'Body map.'
            }
          />
        </View>
        {regions.length > 0 ? (
          <View style={styles.legend} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
            <View style={[styles.swatch, { backgroundColor: stepFill(theme, 5) }]} />
            <Text variant="footnote" tone="secondary" style={styles.legendText}>
              Trained in this workout
            </Text>
          </View>
        ) : null}
        <View style={styles.chips}>
          {result.stats.map((stat) => (
            <View key={stat} style={[styles.stat, { backgroundColor: theme.bgElevated }]}>
              <Text variant="callout" weight="600" tabular>
                {stat}
              </Text>
            </View>
          ))}
        </View>
        {result.bests.map((line, i) => (
          <Text key={i} variant="body" tabular>
            {line}
          </Text>
        ))}
        {result.milestone ? <Text variant="headline">{result.milestone}</Text> : null}
        <ChunkyButton title="Done" onPress={onDone} />
      </ScrollScreen>
    </>
  )
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  content: { paddingHorizontal: LIST_INSET, paddingTop: 8, gap: 12 },
  figure: { alignSelf: 'center', marginTop: -TAG_STRIP },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: {
    minHeight: MIN_TAP_TARGET,
    paddingHorizontal: 16,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 12,
    borderCurve: 'continuous',
    overflow: 'hidden',
  },
  field: { minHeight: 52, justifyContent: 'center', paddingHorizontal: 16, borderRadius: 16, borderCurve: 'continuous' },
  nameInput: { paddingVertical: 12 },
  started: { paddingHorizontal: 4 },
  empty: { paddingHorizontal: 4, paddingVertical: 12 },
  card: { borderRadius: CARD_RADIUS, borderCurve: 'continuous', padding: 16, gap: 2 },
  sets: { marginTop: 8 },
  divided: { borderTopWidth: StyleSheet.hairlineWidth },
  setRow: { flexDirection: 'row', alignItems: 'center', minHeight: MIN_TAP_TARGET, paddingVertical: 8, gap: 12 },
  setRowLarge: { flexDirection: 'column', alignItems: 'flex-start', gap: 2 },
  setTitle: { flex: 1 },
  setTitleRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  best: { paddingHorizontal: 8, paddingVertical: 2, borderRadius: 8, borderWidth: StyleSheet.hairlineWidth },
  setValues: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  setReps: { minWidth: 64, textAlign: 'right' },
  check: { width: 20, alignItems: 'center' },
  addSet: { alignSelf: 'flex-start', marginTop: 4 },
  discard: { alignSelf: 'center', marginTop: 4 },
  pressed: { opacity: 0.5 },
  floor: { position: 'absolute', left: 0, bottom: 0, width: 1, height: 1 },
  dock: { position: 'absolute', left: 0, right: 0, gap: 10, paddingHorizontal: LIST_INSET, paddingTop: 10, borderTopWidth: StyleSheet.hairlineWidth },
  minutes: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  minutesInput: { minWidth: 56, textAlign: 'right', paddingVertical: 0 },
  totals: { paddingHorizontal: 4 },
  legend: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8 },
  swatch: { width: 12, height: 12, borderRadius: 3 },
  legendText: { flexShrink: 1 },
  stat: { paddingHorizontal: 12, paddingVertical: 8, borderRadius: 12, borderCurve: 'continuous' },
})
