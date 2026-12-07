import { router, useFocusEffect } from 'expo-router'
import { useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Platform, type ScrollView, StyleSheet, useWindowDimensions, View } from 'react-native'
import { lastSevenDays } from '../../../src/data/log-day-core'
import { workoutLog } from '../../../src/data/repo'
import { SectionTitle, useLogData } from '../../../src/features/core'
import { DayScreen, noonOf, TrainingActivityCard } from '../../../src/features/home'
import {
  lastSessionNamed,
  muscleHistory,
  sessionLine,
  useMuscleSettings,
  useWorkoutDraft,
  weekLine,
  withDraftSets,
  type MuscleHistory,
} from '../../../src/features/workouts'
import { keepAboveSheet, mapCardState, restDays, sessionsThisWeek, sheetHeight, type MapMode } from '../../../src/features/workouts/map-card-core'
import { daysSinceTrained, effectiveByDay, restedLongest } from '../../../src/features/workouts/muscle-map-core'
import type { Region } from '../../../src/features/workouts/muscles'
import { MuscleMapCard } from '../../../src/features/workouts/MuscleMapCard'
import { useSelectedDay } from '../../../src/hooks/useSelectedDay'
import { useToday } from '../../../src/hooks/useToday'
import { useMotionScale, useTheme } from '../../../src/theme/ThemeProvider'
import { layout } from '../../../src/theme/tokens'
import { openAddMenu } from '../../../src/ui/add-sheet-control'
import { AddMenu } from '../../../src/ui/AddMenu'
import { ListRow, ListSection } from '../../../src/ui/List'
import { tabTitle } from '../../../src/ui/tab-title-core'
import { TabTitleRow } from '../../../src/ui/TabTitleRow'
import { Text } from '../../../src/ui/Text'
import { clearUndo, UndoBar } from '../../../src/ui/UndoBar'

const IOS = Platform.OS === 'ios'
const RECENT_FOLDED = 3
// Longer than the sheet's close animation.
const PENDING_MS = 1000
const NO_HISTORY: MuscleHistory = { days: [], lastTop: new Map(), firstDate: null }
const fmt = (n: number) => Math.round(n).toLocaleString()

/**
 * Workouts, for the day the pinned week strip has selected (the same day Home and Food show):
 * red dots on the strip under days with a workout and a moon on past rest days, this week's
 * sessions, the Muscle Map card (Start and Pick my own today), that day's training card, Repeat
 * Last and Log Other Activity today, and the latest workouts as rows. Training Days live in Profile.
 */
export default function Workouts() {
  const theme = useTheme()
  const day = useSelectedDay()
  const { today } = day
  const isToday = day.offset === 0
  const { state } = useToday(day.date)
  const log = useLogData(
    useCallback(() => workoutLog(today), [today]),
    null,
  )
  // A failed read counts as no lifting yet, so Start still shows instead of holding its place forever.
  const history = useLogData(
    useCallback(() => muscleHistory(today).catch(() => NO_HISTORY), [today]),
    null,
  )
  const draft = useWorkoutDraft()
  const { custom, hidden } = useMuscleSettings()
  // The last lifting session, for Repeat Last.
  const last = useLogData(
    useCallback(() => lastSessionNamed(), []),
    null,
  )
  const [mode, setMode] = useState<MapMode>('last')
  const [allRecent, setAllRecent] = useState(false)
  const [isolated, setIsolated] = useState<Region | null>(null)
  const scrollRef = useRef<ScrollView>(null)
  const scrollY = useRef(0)
  // How far to scroll once the spacer under the page is laid out, so the tapped muscle clears the sheet.
  const pendingScroll = useRef(0)
  const { height: screenHeight } = useWindowDimensions()
  const motionScale = useMotionScale()
  // iOS keeps the page live under a muscle's sheet, and drops a modal presented over it: close the sheet
  // first and present once it is gone (MapSheet's onDismissed).
  const afterSheet = useRef<(() => void) | null>(null)
  const pendingAt = useRef(0)
  // Leaving the page, for a tab or a screen on top, clears its toast, closes a muscle's sheet and
  // forgets a screen still waiting on that sheet, so it never opens over another tab.
  useFocusEffect(
    useCallback(
      () => () => {
        clearUndo()
        setIsolated(null)
        afterSheet.current = null
      },
      [],
    ),
  )
  const present = (go: () => void) => {
    // One screen per close: a second tap while the sheet is still going would open a second one.
    // A close that never reported back (the sheet was already gone) stops blocking after a second.
    if (afterSheet.current && Date.now() - pendingAt.current < PENDING_MS) return
    afterSheet.current = null
    if (!isolated) return go()
    afterSheet.current = go
    pendingAt.current = Date.now()
    setIsolated(null)
  }
  const onSheetDismissed = useCallback(() => {
    const go = afterSheet.current
    afterSheet.current = null
    go?.()
  }, [])

  // Steps count from the real today, with the open workout's sets as today's.
  const h = useMemo(() => withDraftSets(history ?? NO_HISTORY, draft, today), [history, draft, today])
  const eff = useMemo(() => effectiveByDay(h.days, custom), [h, custom])
  const since = useMemo(() => daysSinceTrained(eff, today), [eff, today])
  // Lifting sets ever, not any activity: a Run alone gives Repeat Last nothing to repeat.
  const hasHistory = (history?.firstDate ?? null) !== null
  const rested = useMemo(() => restedLongest(since, h.firstDate, today, hidden), [since, h.firstDate, today, hidden])
  const card = mapCardState({ draft: draft ?? null, rested, hasHistory, mode, isolated })
  const sheet = sheetHeight(screenHeight)

  const onIsolate = useCallback(
    (tap: { region: Region; bottom: number } | null) => {
      pendingScroll.current = tap ? keepAboveSheet(tap.bottom, screenHeight - sheet) : 0
      // A new muscle opened: the screen tapped while the last sheet closed is no longer wanted.
      if (tap) afterSheet.current = null
      setIsolated(tap?.region ?? null)
    },
    [screenHeight, sheet],
  )
  // Before the sheet rises (it opens with this same commit), the page scrolls the muscle above it.
  useLayoutEffect(() => {
    const dy = pendingScroll.current
    pendingScroll.current = 0
    if (dy > 0) scrollRef.current?.scrollTo({ y: scrollY.current + dy, animated: motionScale !== 0 })
  }, [isolated, motionScale])

  // `log.week` is in the strip's order: one count for each of its seven days.
  const marked = useMemo(() => new Set(lastSevenDays(today).filter((_, i) => (log?.week[i] ?? 0) > 0)), [today, log])
  const rests = useMemo(() => (log ? restDays(log.week, today, log.recent.length > 0) : new Set<string>()), [log, today])
  const dayLabel = (date: string) =>
    date === today ? 'Today' : noonOf(date).toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' })

  // A workout is logged to today, so the ways to log one are today's (as Home's quick actions are).
  // Until the draft and the history are read, Start's place is held, so a returning lifter never
  // sees the new-user card first and nothing under it moves when they land.
  const loaded = draft !== undefined && history !== null
  const actions = !isToday
    ? null
    : !loaded
      ? ('loading' as const)
      : {
          onStart: () =>
            present(() => {
              // An empty draft reads Start, so it opens the picker as Start does.
              if (draft && draft.exercises.length > 0) return router.push('/workout' as never)
              // The muscles Start's label names, so the picker opens with them picked.
              const pick = rested.map((x) => x.region).join(',')
              router.push((pick ? { pathname: '/workout-exercise', params: { pick } } : '/workout-exercise') as never)
            }),
          onPickOwn: () => present(() => router.push('/workout-exercise' as never)),
          onTrain: (region: Region) => present(() => router.push({ pathname: '/workout-exercise', params: { pick: region } } as never)),
        }

  const recent = log ? (allRecent ? log.recent : log.recent.slice(0, RECENT_FOLDED)) : []

  return (
    <>
      <DayScreen
        day={day}
        title={<TabTitleRow title={tabTitle('Workouts', day.date, day.today)} {...(IOS ? { trailing: <AddMenu inTitleRow onPress={() => present(() => openAddMenu())} /> } : {})} />}
        marked={marked}
        markedLabel="workout logged"
        markColor={theme.muscle.ramp[3]}
        restDays={rests}
        scrollRef={scrollRef}
        onScroll={(e) => {
          scrollY.current = e.nativeEvent.contentOffset.y
        }}
      >
        <View style={styles.stack}>
          {/* The line keeps its place before the first read, so the card under it never jumps. */}
          <Text variant="subheadline" tone="secondary" tabular style={styles.line}>
            {log ? weekLine(sessionsThisWeek(log.week, today)) : ' '}
          </Text>
          <MuscleMapCard
            today={today}
            history={h}
            custom={custom}
            eff={eff}
            since={since}
            mode={mode}
            onModeChange={setMode}
            state={loaded ? card : { ...card, emptyLine: null }}
            isolated={isolated}
            onIsolate={onIsolate}
            actions={actions}
            onSheetDismissed={onSheetDismissed}
          />
          {state ? <TrainingActivityCard state={state} /> : null}
        </View>

        {isToday ? (
          <ListSection inset={false} style={styles.lower}>
            {/* One workout at a time: Repeat Last is offered only when none is in progress. */}
            {loaded && card.showRepeatLast && last ? (
              <ListRow
                title="Repeat Last"
                subtitle={last.name}
                icon="sync"
                iconColor={theme.activity}
                accessibilityLabel={`Repeat Last, ${last.name}`}
                onPress={() => present(() => router.push({ pathname: '/workout', params: { repeat: String(last.id) } } as never))}
              />
            ) : null}
            {/* Runs, described workouts and typed calories. */}
            <ListRow title="Log Other Activity" icon="run" iconColor={theme.activity} onPress={() => present(() => router.push('/log-exercise'))} />
          </ListSection>
        ) : null}

        {/* No Recent section until there is one: the day card already says nothing was logged. */}
        {log && log.recent.length > 0 ? (
          <>
            <SectionTitle
              title="Recent Workouts"
              {...(log.recent.length > RECENT_FOLDED
                ? { action: { label: allRecent ? 'Show Less' : 'See All', onPress: () => setAllRecent((v) => !v) } }
                : {})}
            />
            <ListSection inset={false} style={styles.recent}>
              {recent.map((w) => {
                // A lifting session shows what was done and opens to its sets.
                if (w.sets > 0) {
                  const done = sessionLine(w)
                  return (
                    <ListRow
                      key={w.id}
                      title={w.name}
                      subtitle={done}
                      value={dayLabel(w.date)}
                      accessibilityLabel={`${w.name}, ${dayLabel(w.date)}, ${done.replaceAll(' · ', ', ')}`}
                      accessibilityHint="Opens the workout"
                      onPress={() => present(() => router.push({ pathname: '/workout-detail', params: { id: String(w.id) } } as never))}
                    />
                  )
                }
                const kcal = w.kcal > 0 ? `${fmt(w.kcal)} kcal` : null
                return (
                  <ListRow
                    key={w.id}
                    title={w.name}
                    {...(kcal ? { subtitle: kcal } : {})}
                    value={dayLabel(w.date)}
                    accessibilityLabel={`${w.name}, ${dayLabel(w.date)}${kcal ? `, ${fmt(w.kcal)} kilocalories` : ''}`}
                  />
                )
              })}
            </ListSection>
          </>
        ) : null}
        {/* Room to scroll a low muscle (Calves) above the sheet; only while one is isolated, at the page's end. */}
        {isolated ? <View style={{ height: sheet }} /> : null}
      </DayScreen>
      {/* No "+" on Android here: no FAB on Workouts. The content keeps its end clearance. */}
      <UndoBar aboveTabBar />
    </>
  )
}

const styles = StyleSheet.create({
  stack: { gap: layout.cardGap },
  // Plain text on the page lines up with the section titles.
  line: { paddingHorizontal: layout.titleInset },
  lower: { marginTop: layout.sectionGap },
  // SectionTitle already spaces itself from what it heads.
  recent: { marginTop: 0 },
})
