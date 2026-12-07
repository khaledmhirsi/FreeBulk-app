import { router, Stack, useLocalSearchParams } from 'expo-router'
import { useHeaderHeight } from 'expo-router/react-navigation'
import { createContext, useContext, useEffect, useImperativeHandle, useMemo, useRef, useState, type ReactElement, type ReactNode, type Ref } from 'react'
import { AccessibilityInfo, Alert, Platform, Pressable, Animated as RNAnimated, StyleSheet, View, type LayoutChangeEvent } from 'react-native'
import Animated, { Easing, runOnJS, useAnimatedStyle, useDerivedValue, useSharedValue, withTiming, type SharedValue } from 'react-native-reanimated'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { localDate, putSetting, setting } from '../src/data/repo'
import {
  DEFAULT_SESSION_NAME,
  editDraft,
  equipmentOf,
  getDraft,
  lastSessionNamed,
  lastSetsFor,
  loadDraft,
  muscleHistory,
  musclesOf,
  newDraft,
  recentExercises,
  REGION_NAMES,
  REGIONS,
  readMuscleSettings,
  saveMuscleSettings,
  startDraft,
  startingSet,
  useMuscleSettings,
  useWorkoutDraft,
  withDraftSets,
  withExercises,
  type MuscleHistory,
  type Region,
} from '../src/features/workouts'
import { BodyMap, COACH_PULSE_MS, TAG_STRIP } from '../src/features/workouts/BodyMap'
import { MapLegend } from '../src/features/workouts/MuscleMapCard'
import { ago, daysSinceTrained, effectiveByDay, lastStep, restedLongest, restedText, type Step } from '../src/features/workouts/muscle-map-core'
import {
  addLabel,
  chooseMuscle,
  guessMuscle,
  lastLine,
  panelHeading,
  panelSections,
  recentChips,
  searchResults,
  titleCase,
  type PickerRow,
  type PickerSection,
} from '../src/features/workouts/picker-core'
import { usePreferences } from '../src/hooks/usePreferences'
import { useMotionScale, useTheme } from '../src/theme/ThemeProvider'
import { MIN_TAP_TARGET } from '../src/theme/tokens'
import { Button } from '../src/ui/Button'
import { CARD_RADIUS } from '../src/ui/Card'
import { ChunkyButton } from '../src/ui/ChunkyButton'
import { haptics } from '../src/ui/haptics'
import { Icon } from '../src/ui/Icon'
import { LIST_INSET } from '../src/ui/List'
import { ScrollScreen } from '../src/ui/ScrollScreen'
import { SheetActions } from '../src/ui/SheetActions'
import { Text } from '../src/ui/Text'
import { closeModal } from '../src/ui/useCloseModal'
import { useLargeText } from '../src/ui/useLargeText'

const IOS = Platform.OS === 'ios'
const BIG = IOS ? 314 : 300
const SMALL = IOS ? 156 : 146
const RESIZE_MS = 280
const COACH_KEY = 'workout.coached'
const COACH_DELAY_MS = 600
const NO_HISTORY: MuscleHistory = { days: [], lastTop: new Map(), firstDate: null }
const ALREADY = 'Already in this workout'
const isRegion = (v: string): v is Region => (REGIONS as readonly string[]).includes(v)
const saveCoached = () => void putSetting(COACH_KEY, '1').catch(() => undefined)

/**
 * Add Exercise: Recent lifts one tap away, and a body map, red by how recently each muscle was
 * trained. Picking muscles opens a panel of the lifts that train them; ticked lifts are added
 * together and the workout opens on the first new one. `pick` (comma-separated regions) starts
 * with those muscles picked. Opened without a workout in progress, Add starts one.
 */
export default function WorkoutExercise() {
  const theme = useTheme()
  const still = useMotionScale() === 0
  const large = useLargeText()
  const insets = useSafeAreaInsets()
  const headerHeight = useHeaderHeight()
  const { prefs } = usePreferences()
  const units = prefs?.units ?? 'metric'
  const draft = useWorkoutDraft()
  const { custom, hidden } = useMuscleSettings()
  const { pick } = useLocalSearchParams<{ pick?: string }>()

  const [today] = useState(() => localDate(Date.now()))
  const [query, setQuery] = useState('')
  const [recent, setRecent] = useState<string[]>([])
  const [history, setHistory] = useState<MuscleHistory | null>(null)
  const [selected, setSelected] = useState<ReadonlySet<Region>>(() => new Set((pick ?? '').split(',').filter(isRegion)))
  const [focus, setFocus] = useState<Region | null>(null)
  // Ticked lift name -> the muscle whose panel section it was ticked in (null: ticked in search).
  const [ticked, setTicked] = useState<ReadonlyMap<string, Region | null>>(new Map())
  const [full, setFull] = useState(false)
  const [footerHeight, setFooterHeight] = useState(0)
  const [coach, setCoach] = useState<Region | null>(null)
  const [list, setList] = useState(false)
  const [screenReader, setScreenReader] = useState(false)
  // A typed name being added as a new lift: its muscles, the first is the main one.
  const [naming, setNaming] = useState<{ name: string; muscles: Region[]; guess: Region | null } | null>(null)
  const picked = useRef(false)
  // A read the Add buttons are waiting on.
  const reading = useRef(false)
  const coached = useRef(false)
  const headingRef = useRef<View>(null)

  // Read once on open: with a screen reader on, the sheet starts on the muscle list.
  useEffect(() => {
    let alive = true
    void AccessibilityInfo.isScreenReaderEnabled().then(
      (on) => {
        if (alive && on) {
          setScreenReader(true)
          setList(true)
        }
      },
      () => undefined,
    )
    return () => {
      alive = false
    }
  }, [])

  useEffect(() => {
    let alive = true
    void recentExercises().then(
      (names) => {
        if (alive) setRecent(names)
      },
      // Without history the body and search still work.
      () => undefined,
    )
    void muscleHistory(today).then(
      (h) => {
        if (alive) setHistory(h)
      },
      () => {
        if (alive) setHistory(NO_HISTORY)
      },
    )
    return () => {
      alive = false
    }
  }, [today])

  const h = useMemo(() => withDraftSets(history ?? NO_HISTORY, draft, today), [history, draft, today])
  const since = useMemo(() => daysSinceTrained(effectiveByDay(h.days, custom), today), [h, custom, today])
  const steps = useMemo(() => Object.fromEntries(REGIONS.map((r) => [r, lastStep(since[r])])) as Record<Region, Step>, [since])
  const inWorkout = useMemo(() => new Set(draft?.exercises.map((e) => e.name.toLowerCase()) ?? []), [draft])
  const newUser = history !== null && history.firstDate === null
  const rested = draft?.exercises.length ? [] : restedLongest(since, h.firstDate, today, hidden)
  const chips = recentChips(recent, inWorkout)

  const searching = query.trim() !== '' && !naming
  const open = selected.size > 0 && !searching && !naming
  const regions = useMemo(() => [...selected], [selected])
  const sections = useMemo(
    () => (open ? panelSections(regions, h, since, inWorkout, units, custom) : []),
    [open, regions, h, since, inWorkout, units, custom],
  )
  // Search: lifts for muscle words first ("legs"), then other name matches, then what was typed.
  const found = useMemo(
    () => (searching ? searchResults(query, recent, h, since, inWorkout, units, custom) : null),
    [searching, query, recent, h, since, inWorkout, units, custom],
  )
  const adding = [...ticked.keys()]
  const dashed = new Set<Region>()
  for (const name of adding) for (const r of musclesOf(name, custom)?.secondary ?? []) if (r !== 'adductors' && !selected.has(r)) dashed.add(r)

  const tagRegion = focus && selected.has(focus) ? focus : (regions[regions.length - 1] ?? null)
  const tag = tagRegion ? { text: `${REGION_NAMES[tagRegion]} · ${ago(since[tagRegion])}`, checked: true } : null

  // With a screen reader the Add button sits right after the panel heading, so it is read next.
  const footer = naming ? 'new' : open && screenReader ? null : searching || open || adding.length > 0 ? 'add' : null
  const showFooter = footer === 'new' || adding.length > 0

  // When the panel opens, the screen reader moves to its heading ("2 Muscles").
  useEffect(() => {
    if (open && headingRef.current) AccessibilityInfo.sendAccessibilityEvent(headingRef.current, 'focus')
  }, [open])

  // The first-tap coach, for a new user, once: the ring pulses twice on Chest.
  const markCoached = () => {
    if (coached.current || !newUser) return
    coached.current = true
    setCoach(null)
    saveCoached()
  }
  useEffect(() => {
    if (still || !newUser) return
    let alive = true
    const timers: ReturnType<typeof setTimeout>[] = []
    void setting(COACH_KEY).then(
      (done) => {
        if (!alive || done) return
        timers.push(
          setTimeout(() => {
            if (coached.current) return
            setCoach('chest')
            timers.push(
              setTimeout(() => {
                coached.current = true
                setCoach(null)
                saveCoached()
              }, 2 * COACH_PULSE_MS),
            )
          }, COACH_DELAY_MS),
        )
      },
      () => undefined,
    )
    return () => {
      alive = false
      timers.forEach(clearTimeout)
    }
  }, [still, newUser])

  const toggleMuscle = (r: Region) => {
    markCoached()
    const next = new Set(selected)
    if (next.has(r)) {
      next.delete(r)
      // Its lifts leave the panel, so the ones ticked there stop counting; search ticks stay.
      setTicked(new Map([...ticked].filter(([, from]) => from !== r)))
    } else {
      next.add(r)
      setFocus(r)
    }
    if (next.size === 0) setFull(false)
    setSelected(next)
  }

  const pickRested = () => {
    markCoached()
    haptics.selection()
    setSelected(new Set([...selected, ...rested.map((x) => x.region)]))
    setFocus(rested[rested.length - 1]?.region ?? null)
  }

  const toggleLift = (row: PickerRow, from: Region | null) => {
    if (row.inWorkout) {
      AccessibilityInfo.announceForAccessibility(ALREADY)
      return
    }
    haptics.selection()
    const next = new Map(ticked)
    if (next.has(row.name)) next.delete(row.name)
    else next.set(row.name, from)
    setTicked(next)
  }

  async function add(names: readonly string[]) {
    if (picked.current || reading.current || names.length === 0) return
    let current = getDraft()
    // Not read yet (or the read failed): starting a new one now could replace the stored workout, so read it again.
    if (current === undefined) {
      // A second tap during the read waits for this one, so a failure says so once.
      reading.current = true
      try {
        await loadDraft()
      } finally {
        reading.current = false
      }
      current = getDraft()
      if (picked.current) return
      if (current === undefined) {
        Alert.alert('Couldn’t Read Your Workout', 'Nothing was added. Try again.')
        return
      }
    }
    picked.current = true
    markCoached()
    const list = await Promise.all(
      names.map(async (name) => ({
        name,
        lastTime: await lastSetsFor(name).catch(() => []),
        fallback: startingSet(equipmentOf(name), units),
      })),
    )
    haptics.success()
    if (current) {
      editDraft((d) => withExercises(d, list))
      closeModal()
      return
    }
    const last = await lastSessionNamed().catch(() => null)
    startDraft(withExercises(newDraft(last?.name ?? DEFAULT_SESSION_NAME, Date.now()), list))
    closeModal()
    router.push('/workout' as never)
  }

  const addOne = (name: string) => {
    if (inWorkout.has(name.toLowerCase())) {
      AccessibilityInfo.announceForAccessibility(ALREADY)
      return
    }
    void add([name])
  }

  const startNaming = (typed: string) => {
    const name = titleCase(typed)
    const guess = guessMuscle(name)
    setNaming({ name, muscles: guess ? [guess] : [], guess })
  }

  const pickNewMuscle = (r: Region) => {
    if (!naming) return
    haptics.selection()
    setNaming({ ...naming, muscles: chooseMuscle(naming.muscles, r) })
  }

  function muscleMenu(r: Region) {
    // Built on what is stored, read now if it was not yet: writing over nothing would wipe the custom muscles.
    void readMuscleSettings().then((stored) => {
      if (!stored) {
        Alert.alert('Couldn’t Read Your Muscles', 'Nothing was changed. Try again.')
        return
      }
      const isHidden = stored.hidden.includes(r)
      Alert.alert(REGION_NAMES[r], undefined, [
        { text: 'Cancel', style: 'cancel' },
        {
          text: isHidden ? 'Suggest Again' : "Don't Suggest This Muscle",
          onPress: () => void saveMuscleSettings({ ...stored, hidden: isHidden ? stored.hidden.filter((x) => x !== r) : [...stored.hidden, r] }),
        },
      ])
    })
  }

  // Without muscles nothing is stored, so the new lift counts nowhere until it has one.
  async function addNew(withMuscles: boolean) {
    if (!naming || picked.current || reading.current) return
    const { name, muscles } = naming
    if (withMuscles && muscles.length > 0) {
      // Written over what is stored, read now if it was not yet: writing over nothing would wipe the
      // other custom lifts and the hidden list.
      reading.current = true
      let stored
      try {
        stored = await readMuscleSettings()
      } finally {
        reading.current = false
      }
      if (!stored) {
        Alert.alert('Couldn’t Save the Muscles', 'Nothing was added. Try again, or add it without a muscle.')
        return
      }
      await saveMuscleSettings({
        custom: { ...stored.custom, [name.toLowerCase()]: { primary: [muscles[0]], secondary: muscles.slice(1) } },
        hidden: stored.hidden,
      })
    }
    // The new lift joins whatever was already ticked.
    if (inWorkout.has(name.toLowerCase())) {
      AccessibilityInfo.announceForAccessibility(ALREADY)
      void add(adding)
    } else void add([...adding, name])
  }

  const pickFromList = (r: Region) => {
    haptics.selection()
    toggleMuscle(r)
  }

  // The scroll view's direct children, so each muscle header can pin (stickyHeaderIndices counts these).
  const page: ReactElement[] = []
  const sticky: number[] = []
  const pushSections = (items: readonly PickerSection[], panel: boolean) =>
    items.forEach((s, si) => {
      sticky.push(page.length)
      page.push(
        <View key={`head-${s.region}`} style={[styles.sectionHead, { backgroundColor: theme.card }]}>
          <Text variant="subheadline" accessibilityRole="header">
            <Text variant="subheadline" weight="700">
              {REGION_NAMES[s.region]}
            </Text>
            <Text variant="subheadline" tone="secondary">
              {s.header.slice(REGION_NAMES[s.region].length)}
            </Text>
          </Text>
        </View>,
      )
      page.push(
        <View key={`rows-${s.region}`} style={[styles.sectionRows, panel && si === items.length - 1 ? styles.panelEnd : null, { backgroundColor: theme.card }]}>
          {s.groups.map((g, gi) => (
            <View key={g.title ?? `main-${gi}`}>
              {g.title ? (
                <Text variant="footnote" tone="secondary" weight="600" style={styles.groupTitle}>
                  {g.title}
                </Text>
              ) : null}
              {g.rows.map((row, ri) => (
                <LiftRow key={row.name} row={row} ticked={ticked.has(row.name)} divided={ri > 0} onPress={() => toggleLift(row, panel ? s.region : null)} />
              ))}
            </View>
          ))}
        </View>,
      )
    })

  if (naming) {
    page.push(
      <View key="new-head" style={styles.newHead}>
        <Text variant="title3" weight="700" accessibilityRole="header">
          Which muscle does it work?
        </Text>
        <Text variant="callout" tone="secondary">{`${naming.name}. Pick up to 2, the main one first. Optional.`}</Text>
      </View>,
    )
    page.push(
      <View key="new-rows" style={[styles.card, { backgroundColor: theme.card }]}>
        {REGIONS.map((r, i) => {
          const at = naming.muscles.indexOf(r)
          const sub = at === 0 ? (r === naming.guess ? 'Main muscle · best guess' : 'Main muscle') : at === 1 ? 'Also trains' : ''
          return (
            <LiftRow
              key={r}
              row={{ name: REGION_NAMES[r], sub, inWorkout: false }}
              ticked={at >= 0}
              divided={i > 0}
              onPress={() => pickNewMuscle(r)}
            />
          )
        })}
      </View>,
    )
  } else if (found) {
    pushSections(found.sections, false)
    if (found.others.length > 0 || found.typed) {
      const typed = found.typed
      page.push(
        <View key="others" style={[styles.sectionRows, styles.panelEnd, { backgroundColor: theme.card }]}>
          {found.others.length > 0 && found.sections.length > 0 ? (
            <Text variant="footnote" tone="secondary" weight="600" accessibilityRole="header" style={styles.groupTitle}>
              Other matches
            </Text>
          ) : null}
          {found.others.map((row, ri) => (
            <LiftRow key={row.name.toLowerCase()} row={row} ticked={ticked.has(row.name)} divided={ri > 0} onPress={() => toggleLift(row, null)} />
          ))}
          {typed ? (
            <Pressable
              onPress={() => startNaming(typed)}
              accessibilityRole="button"
              accessibilityLabel={`Add “${typed}”`}
              accessibilityHint="Adds it as a new exercise"
              android_ripple={{ color: theme.border as string }}
              style={({ pressed }) => [
                styles.row,
                found.others.length > 0 ? { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: theme.border } : null,
                IOS && pressed ? { backgroundColor: theme.bgSunken } : null,
              ]}
            >
              <View style={styles.chipIcon}>
                <View style={[StyleSheet.absoluteFill, { backgroundColor: theme.link, opacity: 0.12 }]} />
                <Icon name="add" size={15} color={theme.link} weight="bold" />
              </View>
              <Text variant="body" color={theme.link} style={styles.fill}>{`Add “${typed}”`}</Text>
            </Pressable>
          ) : null}
        </View>,
      )
    }
  } else {
    if (!open && chips.length > 0) {
      page.push(
        <View key="recent" style={styles.recent}>
          <Text variant="footnote" tone="secondary" weight="600" accessibilityRole="header" style={styles.label}>
            Recent
          </Text>
          <View style={styles.chips}>
            {chips.map(({ name, added }) => {
              const last = lastLine(h.lastTop.get(name.toLowerCase()), units)
              return (
                <View key={name.toLowerCase()} style={large ? styles.chipWide : styles.chip}>
                  <ChunkyButton
                    variant="card"
                    title={name}
                    accessibilityLabel={added ? `${name}, ${ALREADY.toLowerCase()}` : `Add ${name}${last ? `, ${last}` : ''}`}
                    onPress={() => addOne(name)}
                  >
                    <View style={styles.chipBody}>
                      <View style={styles.fill}>
                        <Text variant="subheadline" weight="700" {...(large ? {} : { numberOfLines: 1 })}>
                          {name}
                        </Text>
                        {added ? (
                          <InWorkoutTag />
                        ) : last ? (
                          <Text variant="footnote" tone="secondary" tabular {...(large ? {} : { numberOfLines: 1 })}>
                            {last}
                          </Text>
                        ) : null}
                      </View>
                      <View style={styles.chipIcon}>
                        <View style={[StyleSheet.absoluteFill, { backgroundColor: added ? theme.border : theme.link, opacity: added ? 1 : 0.12 }]} />
                        <Icon name={added ? 'check' : 'add'} size={15} color={added ? theme.textMuted : theme.link} weight="bold" />
                      </View>
                    </View>
                  </ChunkyButton>
                </View>
              )
            })}
          </View>
        </View>,
      )
    }
    if (!(open && full) && list) {
      page.push(
        <View key="muscles" style={[styles.card, open ? styles.bodyCardOpen : null, { backgroundColor: theme.card }]}>
          {REGIONS.map((r, i) => {
            const days = since[r]
            const on = selected.has(r)
            return (
              <LiftRow
                key={r}
                row={{ name: REGION_NAMES[r], sub: days === null ? 'Not trained yet' : `Trained ${ago(days)}`, inWorkout: false }}
                label={`${REGION_NAMES[r]}, ${days === null ? 'not trained yet' : `last trained ${ago(days)}`}, ${on ? 'selected' : 'not selected'}`}
                ticked={on}
                divided={i > 0}
                onPress={() => pickFromList(r)}
                onLongPress={() => muscleMenu(r)}
                a11yAction={hidden.includes(r) ? 'Suggest Again' : "Don't Suggest This Muscle"}
              />
            )
          })}
        </View>,
      )
    } else if (!(open && full)) {
      page.push(
        <View key="body" style={[styles.bodyCard, open ? styles.bodyCardOpen : null, { backgroundColor: theme.card }]}>
          <Figures target={open ? SMALL : BIG} still={still}>
            {(height, scale) => (
              <BodyMap
                height={height}
                figureScale={scale}
                steps={steps}
                selected={selected}
                dashed={dashed}
                tag={tag}
                coachAt={coach}
                onTap={toggleMuscle}
                onLongPress={muscleMenu}
                accessibilityLabel={
                  selected.size > 0
                    ? `Body map. Picked: ${regions.map((r) => REGION_NAMES[r]).join(', ')}.`
                    : 'Body map. Colour shows days since each muscle was trained.'
                }
              />
            )}
          </Figures>
          <MapLegend mode="last" />
        </View>,
      )
    }
    if (!open && rested.length > 0) {
      page.push(
        <View key="rested" style={[styles.rested, large ? styles.restedLarge : null, { backgroundColor: theme.card }]}>
          <View style={large ? null : styles.fill}>
            <Text variant="footnote" tone="secondary">
              Rested longest
            </Text>
            <Text variant="callout">{restedText(rested)}</Text>
          </View>
          <ChunkyButton title="Pick These" size="small" onPress={pickRested} />
        </View>,
      )
    }
    if (!open && newUser) {
      page.push(
        <Text key="hint" variant="callout" tone="secondary" align="center" style={styles.hint}>
          Tap a muscle to see the lifts that train it.
        </Text>,
      )
    }
    if (open) {
      page.push(
        <View key="panel" style={[styles.panelTop, { backgroundColor: theme.card }]}>
          <Pressable
            onPress={() => setFull(!full)}
            accessibilityRole="button"
            accessibilityLabel={full ? (list ? 'Show the muscles' : 'Show the body') : 'Expand list'}
            accessibilityState={{ expanded: full }}
            style={styles.grab}
          >
            <View style={[styles.grabBar, { backgroundColor: theme.textFaint }]} />
          </Pressable>
          <View ref={headingRef} accessible accessibilityRole="header" style={styles.heading}>
            <Text variant="title3" weight="700">
              {panelHeading(selected.size)}
            </Text>
          </View>
          {screenReader && adding.length > 0 ? (
            <View style={styles.inlineAdd}>
              <ChunkyButton title={addLabel(adding.length)} onPress={() => void add(adding)} />
            </View>
          ) : null}
        </View>,
      )
      pushSections(sections, true)
    }
  }

  return (
    <>
      <Stack.Screen
        options={{
          headerSearchBarOptions: {
            placeholder: 'Search exercises',
            hideWhenScrolling: false,
            autoCapitalize: 'words',
            ...(IOS ? { placement: 'stacked' as const } : {}),
            onChangeText: (e) => {
              setQuery(e.nativeEvent.text)
              setNaming(null)
            },
          },
          // Android: a text action goes in headerRight (expo-router's toolbar button needs an image icon there).
          ...(IOS
            ? {}
            : { headerRight: () => (naming ? null : <Button title={list ? 'Body' : 'List'} variant="plain" onPress={() => setList(!list)} />) }),
        }}
      />
      <SheetActions cancel={{ label: 'Close', onPress: () => closeModal() }} />
      {IOS && !naming ? (
        <Stack.Toolbar placement="right">
          <Stack.Toolbar.Button accessibilityLabel={list ? 'Body' : 'List'} onPress={() => setList(!list)}>
            {list ? 'Body' : 'List'}
          </Stack.Toolbar.Button>
        </Stack.Toolbar>
      ) : null}
      <PinTop.Provider value={IOS ? headerHeight : 0}>
        <ScrollScreen
          keyboardDismissMode="on-drag"
          automaticallyAdjustKeyboardInsets
          contentContainerStyle={[styles.content, open || searching ? { gap: 0 } : null, footer ? { paddingBottom: footerHeight + 16 } : null]}
          stickyHeaderIndices={sticky}
          // iOS: the bar is transparent, so headers pin below it; RN's own pin ignores the automatic inset.
          {...(IOS ? { StickyHeaderComponent: PinnedHeader } : {})}
        >
          {page}
        </ScrollScreen>
      </PinTop.Provider>

      {/* Laid out from the moment the panel or search opens, so the list's room for it never changes; shown while any lift is ticked. */}
      {footer ? (
        <View
          pointerEvents={showFooter ? 'auto' : 'none'}
          accessibilityElementsHidden={!showFooter}
          importantForAccessibility={showFooter ? 'auto' : 'no-hide-descendants'}
          onLayout={(e) => setFooterHeight(e.nativeEvent.layout.height)}
          style={[
            styles.footer,
            {
              paddingBottom: Math.max(insets.bottom, 12),
              opacity: showFooter ? 1 : 0,
              backgroundColor: theme.bg,
              borderTopColor: theme.border,
            },
          ]}
        >
          {naming ? (
            <>
              <ChunkyButton title={`Add ${naming.name}`} disabled={naming.muscles.length === 0} onPress={() => void addNew(true)} />
              <Pressable onPress={() => void addNew(false)} accessibilityRole="button" style={styles.link}>
                <Text variant="body" weight="600" color={theme.link}>
                  Add Without Muscle
                </Text>
              </Pressable>
            </>
          ) : (
            <ChunkyButton title={addLabel(Math.max(1, adding.length))} onPress={() => void add(adding)} />
          )}
        </View>
      ) : null}
    </>
  )
}

/**
 * The figures at `target` pt. A resize scales the figure row (never a per-frame `height`, which redraws every
 * path) while the box and its 32 pt tag strip follow in layout; then the real height is set once, at the same
 * size, so nothing moves and taps are resolved at the size on screen.
 */
function Figures({
  target,
  still,
  children,
}: {
  target: number
  still: boolean
  children: (height: number, scale: SharedValue<number>) => ReactNode
}) {
  const [height, setHeight] = useState(target)
  const size = useSharedValue(target)

  useEffect(() => {
    if (still) {
      size.value = target
      setHeight(target)
      return
    }
    size.value = withTiming(target, { duration: RESIZE_MS, easing: Easing.out(Easing.cubic) }, (done) => {
      if (done) runOnJS(setHeight)(target)
    })
  }, [target, still, size])

  const scale = useDerivedValue(() => size.value / height, [height])
  const box = useAnimatedStyle(() => ({ height: TAG_STRIP + size.value }))
  return <Animated.View style={[styles.figures, box]}>{children(height, scale)}</Animated.View>
}

/**
 * iOS sticky header for a scroll view under a transparent bar: pins `PinTop` pt below the frame's top. RN's own
 * pins at the frame's top, under the bar, because it ignores the automatic content inset.
 */
const PinTop = createContext(0)
function PinnedHeader({
  ref,
  children,
  onLayout,
  scrollAnimatedValue,
  nextHeaderLayoutY,
}: {
  ref?: Ref<{ setNextHeaderY: (y: number) => void }>
  children?: ReactNode
  onLayout: (e: LayoutChangeEvent) => void
  scrollAnimatedValue: RNAnimated.Value
  nextHeaderLayoutY?: number | null
}) {
  const top = useContext(PinTop)
  const [layout, setLayout] = useState<{ y: number; height: number } | null>(null)
  const [nextY, setNextY] = useState(nextHeaderLayoutY ?? null)
  useImperativeHandle(ref, () => ({ setNextHeaderY: setNextY }), [])
  const translateY = useMemo(() => {
    if (!layout) return 0
    const start = layout.y - top
    // Pushed up by the next header: it stops moving once it meets it.
    const stop = nextY == null ? null : Math.max(0, nextY - layout.y - layout.height)
    return scrollAnimatedValue.interpolate(
      stop == null
        ? { inputRange: [start - 1, start, start + 1], outputRange: [0, 0, 1] }
        : { inputRange: [start - 1, start, start + stop, start + stop + 1], outputRange: [0, 0, stop, stop] },
    )
  }, [layout, nextY, top, scrollAnimatedValue])
  return (
    <RNAnimated.View
      onLayout={(e) => {
        onLayout(e)
        setLayout({ y: e.nativeEvent.layout.y, height: e.nativeEvent.layout.height })
      }}
      style={{ zIndex: 10, transform: [{ translateY }] }}
    >
      {children}
    </RNAnimated.View>
  )
}

function InWorkoutTag() {
  const theme = useTheme()
  return (
    <View style={styles.tag}>
      <View style={[StyleSheet.absoluteFill, { backgroundColor: theme.link, opacity: 0.16 }]} />
      <Text variant="caption1" weight="700">
        In workout
      </Text>
    </View>
  )
}

function LiftRow({
  row,
  ticked,
  divided,
  label,
  onPress,
  onLongPress,
  a11yAction,
}: {
  row: PickerRow
  ticked: boolean
  divided: boolean
  label?: string
  onPress: () => void
  onLongPress?: () => void
  /** Label of the screen-reader twin of the long-press. */
  a11yAction?: string
}) {
  const theme = useTheme()
  return (
    <Pressable
      onPress={onPress}
      {...(onLongPress ? { onLongPress } : {})}
      {...(onLongPress && a11yAction
        ? {
            accessibilityActions: [{ name: 'longpress', label: a11yAction }],
            onAccessibilityAction: (e: { nativeEvent: { actionName: string } }) => {
              if (e.nativeEvent.actionName === 'longpress') onLongPress()
            },
          }
        : {})}
      accessibilityRole="checkbox"
      accessibilityState={{ checked: ticked }}
      accessibilityLabel={label ?? [row.name, row.inWorkout ? 'in workout' : '', row.sub].filter(Boolean).join(', ')}
      android_ripple={{ color: theme.border as string }}
      style={({ pressed }) => [styles.row, divided ? { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: theme.border } : null, IOS && pressed ? { backgroundColor: theme.bgSunken } : null]}
    >
      <View style={styles.fill}>
        <View style={styles.rowTitle}>
          <Text variant="body">{row.name}</Text>
          {row.inWorkout ? <InWorkoutTag /> : null}
        </View>
        {row.sub ? (
          <Text variant="footnote" tone="secondary" tabular>
            {row.sub}
          </Text>
        ) : null}
      </View>
      <View style={[styles.check, { borderColor: ticked ? theme.tint : theme.textFaint, backgroundColor: ticked ? theme.tint : 'transparent' }]}>
        {ticked ? <Icon name="check" size={15} color={theme.onTint} weight="bold" /> : null}
      </View>
    </Pressable>
  )
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  content: { paddingHorizontal: LIST_INSET, paddingTop: 8, gap: 12 },
  recent: { gap: 6 },
  label: { paddingHorizontal: 4 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: { flexBasis: '40%', flexGrow: 1 },
  chipWide: { flexBasis: '100%' },
  chipBody: { alignSelf: 'stretch', flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 7 },
  chipIcon: { width: 26, height: 26, borderRadius: 13, overflow: 'hidden', alignItems: 'center', justifyContent: 'center' },
  bodyCard: { borderRadius: CARD_RADIUS, borderCurve: 'continuous', paddingTop: 10, paddingBottom: 12 },
  bodyCardOpen: { marginBottom: 12 },
  card: { borderRadius: CARD_RADIUS, borderCurve: 'continuous', overflow: 'hidden' },
  newHead: { gap: 4, paddingHorizontal: 4 },
  inlineAdd: { paddingHorizontal: 16, paddingBottom: 8 },
  link: { minHeight: MIN_TAP_TARGET, alignItems: 'center', justifyContent: 'center' },
  figures: { alignItems: 'center' },
  rested: { flexDirection: 'row', alignItems: 'center', gap: 12, borderRadius: CARD_RADIUS, borderCurve: 'continuous', paddingVertical: 10, paddingLeft: 16, paddingRight: 12 },
  restedLarge: { flexDirection: 'column', alignItems: 'stretch' },
  hint: { paddingHorizontal: 4 },
  panelTop: { marginHorizontal: -LIST_INSET, borderTopLeftRadius: CARD_RADIUS, borderTopRightRadius: CARD_RADIUS, borderCurve: 'continuous' },
  grab: { height: MIN_TAP_TARGET, alignItems: 'center', justifyContent: 'center' },
  grabBar: { width: IOS ? 36 : 32, height: IOS ? 5 : 4, borderRadius: 3 },
  heading: { paddingHorizontal: 16, paddingBottom: 4 },
  sectionHead: { marginHorizontal: -LIST_INSET, paddingHorizontal: 16, paddingTop: 10, paddingBottom: 4 },
  sectionRows: { marginHorizontal: -LIST_INSET },
  panelEnd: { paddingBottom: 8 },
  groupTitle: { paddingHorizontal: 16, paddingTop: 8 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 56, paddingHorizontal: 16, paddingVertical: 8 },
  rowTitle: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 6 },
  check: { width: 28, height: 28, borderRadius: 14, borderWidth: 2, alignItems: 'center', justifyContent: 'center' },
  tag: { alignSelf: 'flex-start', overflow: 'hidden', borderRadius: 6, paddingHorizontal: 7, paddingVertical: 1, marginTop: 1 },
  footer: { position: 'absolute', left: 0, right: 0, bottom: 0, paddingHorizontal: LIST_INSET, paddingTop: 10, borderTopWidth: StyleSheet.hairlineWidth },
})
