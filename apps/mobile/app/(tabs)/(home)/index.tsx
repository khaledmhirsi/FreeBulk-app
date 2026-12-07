import { useEffect, useRef, useState } from 'react'
import { AccessibilityInfo, ActivityIndicator, StyleSheet, View } from 'react-native'
import { onLogChanged } from '../../../src/data/events'
import { named } from '../../../src/diagnostics/errors'
import { runAdaptive, type AdaptiveOutcome } from '../../../src/data/repo'
import { dayOf, WATER_GLASS_ML, weekdayIndex } from '../../../src/features/game'
import { AreaGrid, DayScreen, Hero, homeCards, useWaterGoal, useWaterToday, workoutTile } from '../../../src/features/home'
import { useSleep } from '../../../src/features/sleep'
import { startCard, useWorkoutDraft } from '../../../src/features/workouts'
import { useSelectedDay } from '../../../src/hooks/useSelectedDay'
import { useToday, type TodayState } from '../../../src/hooks/useToday'
import { useTheme } from '../../../src/theme/ThemeProvider'
import { layout } from '../../../src/theme/tokens'
import { AddMenu } from '../../../src/ui/AddMenu'
import { CARD_RADIUS } from '../../../src/ui/Card'
import { Notice } from '../../../src/ui/Notice'
import { Text } from '../../../src/ui/Text'
import { UndoBar } from '../../../src/ui/UndoBar'
import { WeekDots } from '../../../src/ui/WeekDots'

const fmt = (n: number) => Math.round(n).toLocaleString()

/**
 * Home: the selected day at a glance, short enough to fit one screen. The week strip is pinned
 * above the page (DayScreen), as on Food and Workouts.
 *
 *   How am I doing on protein?   the hero: protein and calorie rings, the streak
 *   Food, water, sleep, workout  four area cards, each opening its screen, with one
 *                                quick action today (a glass of water, a workout)
 *   This week                    the days protein was hit, Monday to Sunday
 *
 * The detail lives in the Food and Workouts tabs. A past day shows what was logged on it.
 *
 * Three rules it will not break, all of them about not moralising:
 *
 *   A day with nothing logged is an invitation, in a neutral colour. Never
 *   "missed", never red: red is reserved for safety warnings.
 *
 *   Over target is STATED, not scolded, and for a gain goal reaching the
 *   target is the success state.
 *
 *   Pending scans contribute ZERO calories and show as a count. A number that
 *   silently grows later is worse than one that is visibly incomplete.
 */
export default function Home() {
  const day = useSelectedDay()
  const { state, error } = useToday(day.date)

  const [adaptive, setAdaptive] = useState<AdaptiveOutcome | null>(null)

  // The adaptive loop: once when Home mounts, on a new day, and after a meal or a weigh-in (its
  // two inputs). Not on focus: coming back to this tab reads nothing. A target it changes reaches
  // this screen through useToday's change subscription.
  const { today } = day
  useEffect(() => {
    let alive = true
    // One at a time: two runs side by side could both learn on the same day.
    let busy = false
    const run = () => {
      if (busy) return
      busy = true
      void runAdaptive(Date.now())
        .then(
          (outcome) => {
            if (alive) setAdaptive(outcome)
          },
          () => undefined,
        )
        .finally(() => {
          busy = false
        })
    }
    run()
    const off = onLogChanged((change) => {
      if (change === 'meal' || change === 'weight') run()
    })
    return () => {
      alive = false
      off()
    }
  }, [today])

  return (
    <>
      <DayScreen day={day}>
        {/* A spinner only before the first read: after it, the last day shown stays until the next one lands. */}
        {!state && error ? (
          // The database did not open or a read failed: say so instead of spinning for good.
          <Notice title="Couldn’t Load Your Log">{named('HOME-LOAD', 'Close FreeBulk and open it again.', error)}</Notice>
        ) : !state ? (
          <View style={styles.loading}>
            <ActivityIndicator />
          </View>
        ) : (
          <HomeBody state={state} adaptive={adaptive} today={today} />
        )}
      </DayScreen>
      {/* After the page: on Android the Log button and the snackbar have to paint above it. */}
      <AddMenu />
      <UndoBar aboveTabBar />
    </>
  )
}

function HomeBody({ state, adaptive, today }: { state: TodayState; adaptive: AdaptiveOutcome | null; today: string }) {
  const theme = useTheme()
  const water = useWaterToday()
  const goal = useWaterGoal(state.training.isTraining)
  const waterMl = state.isToday ? water.total : water.g ? dayOf(water.g.history, state.date).water_ml : 0
  // The night that ended on the selected day. While another day's is being read the last answer
  // stays, so a day change never blanks the card.
  const read = useSleep(state.date)
  const shown = useRef(read)
  if (read !== undefined) shown.current = read
  const workout = workoutTile(state.exercise.entries, state.training.isTraining)
  const draft = useWorkoutDraft()
  const cards = homeCards({
    isToday: state.isToday,
    meals: state.totals.mealCount,
    kcal: state.totals.kcal,
    kcalTarget: state.budget?.targetKcal ?? null,
    waterMl,
    waterGoalMl: goal,
    // Undefined until the first read lands: the card stays blank rather than offering a log that may exist.
    sleepMinutes: shown.current === undefined ? undefined : (shown.current?.minutes ?? null),
    workout,
    isTraining: state.training.isTraining,
    // The Workouts tab's own check: a draft with nothing added yet is started again, not resumed.
    workoutInProgress: startCard(draft ?? null).value === 'Resume Workout',
  })

  return (
    <View style={styles.stack}>
      <Hero state={state} />
      {state.isToday && adaptive?.surfaced ? (
        <Notice tone="info" icon="target">
          {`Your target is now ${fmt(adaptive.newKcal ?? 0)} kcal. ${adaptive.explanation ?? ''}`}
        </Notice>
      ) : null}
      <AreaGrid
        cards={cards}
        onGlass={() => {
          const next = water.nudge(WATER_GLASS_ML)
          if (next !== null) AccessibilityInfo.announceForAccessibility(`${fmt(next)} of ${fmt(goal)} millilitres of water.`)
        }}
      />
      {/* The real week, whichever day is selected: weekSolid is read for today. */}
      <View style={[styles.week, { backgroundColor: theme.bgElevated }]}>
        <Text variant="subheadline" weight="600" tone="secondary">
          Days you hit protein this week
        </Text>
        <WeekDots solid={state.weekSolid} todayIndex={weekdayIndex(today)} area="protein" />
      </View>
    </View>
  )
}

const styles = StyleSheet.create({
  loading: { paddingVertical: 80, alignItems: 'center' },
  stack: { gap: layout.cardGap },
  week: { gap: 12, padding: layout.cardPadding, borderRadius: CARD_RADIUS, borderCurve: 'continuous' },
})
