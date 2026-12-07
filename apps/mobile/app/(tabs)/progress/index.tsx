import { router, useFocusEffect } from 'expo-router'
import { setLogDay } from '../../../src/data/log-day'
import { useCallback, useMemo, useState } from 'react'
import { ActivityIndicator, Platform, StyleSheet, View } from 'react-native'
import { bmi, computeTrend, recommendedRateBand, trendSlopeLbPerWeek, type TrendPoint, type WeightPoint } from '@nutai/goals'
import { currentGoal, db, setting, weightHistory, type CurrentGoal } from '../../../src/data/repo'
import { SectionTitle, useLogData } from '../../../src/features/core'
import { LessonCards, showStreak, weekdayIndex, WeeklyCard } from '../../../src/features/game'
import { PaceCoachCard, ProteinConsistencyCard, bandText, useTrainingDay } from '../../../src/features/training'
import { useHasRecentLogs } from '../../../src/features/training/LifterProgress'
import { useToday } from '../../../src/hooks/useToday'
import { useTheme } from '../../../src/theme/ThemeProvider'
import { layout } from '../../../src/theme/tokens'
import { openAddMenu } from '../../../src/ui/add-sheet-control'
import { ADD_MENU_CLEARANCE, AddMenu } from '../../../src/ui/AddMenu'
import { BigButton } from '../../../src/ui/BigButton'
import { useLargeText } from '../../../src/ui/useLargeText'
import { UndoBar } from '../../../src/ui/UndoBar'
import { CARD_RADIUS, HighlightCard, Metric } from '../../../src/ui/Card'
import { ListRow, ListSection } from '../../../src/ui/List'
import { ScrollScreen } from '../../../src/ui/ScrollScreen'
import { Segmented } from '../../../src/ui/Segmented'
import { StreakBadge } from '../../../src/ui/StreakBadge'
import { Text } from '../../../src/ui/Text'
import { TrendChart, type TrendBand, type TrendDatum } from '../../../src/ui/TrendChart'
import { WeekDots } from '../../../src/ui/WeekDots'

const LB_PER_KG = 2.20462
const IOS = Platform.OS === 'ios'

type RangeKey = 'W' | 'M' | '6M' | 'Y' | 'All'
const RANGES: ReadonlyArray<{ value: RangeKey; label: string; days: number }> = [
  { value: 'W', label: 'W', days: 7 },
  { value: 'M', label: 'M', days: 30 },
  { value: '6M', label: '6M', days: 182 },
  { value: 'Y', label: 'Y', days: 365 },
  { value: 'All', label: 'All', days: Number.POSITIVE_INFINITY },
]

const CHANGE_WINDOWS = [3, 7, 14, 30, 90] as const
/** How far back the recommended corridor on the chart starts. */
const BAND_DAYS = 28

/** Everything the page reads for itself, in one go. */
async function loadProgress(): Promise<{ points: WeightPoint[]; goal: CurrentGoal | null; goalKg: number | null; heightCm: number | null }> {
  const h = await db()
  const [points, goal, target, profile] = await Promise.all([
    weightHistory(),
    currentGoal(),
    setting('goal.desiredWeightKg', ''),
    h.get<{ height_cm: number }>('SELECT height_cm FROM user_profile WHERE id = 1'),
  ])
  return { points, goal, goalKg: target ? Number(target) : null, heightCm: profile?.height_cm ?? null }
}
const NO_POINTS: WeightPoint[] = []

const MONTH = ['J', 'F', 'M', 'A', 'M', 'J', 'J', 'A', 'S', 'O', 'N', 'D']
const WEEKDAY = ['S', 'M', 'T', 'W', 'T', 'F', 'S']

export default function Progress() {
  const theme = useTheme()
  const { state: today } = useToday()
  const experience = useTrainingDay().day?.experience ?? 'intermediate'

  // Read when the tab mounts and again after a log change (a weigh-in, a new goal), not on focus:
  // coming back to Progress shows the chart it already has, at once. Null until the first read.
  const loaded = useLogData(loadProgress, null)
  const points = loaded?.points ?? NO_POINTS
  const goal = loaded?.goal ?? null
  const heightCm = loaded?.heightCm ?? null
  const goalKg = loaded?.goalKg ?? null
  const [range, setRange] = useState<RangeKey>('M')

  // The week strip's past day is not on screen here: a log from this tab goes to today.
  useFocusEffect(useCallback(() => setLogDay(null), []))

  const imperial = today?.prefs.units === 'imperial'
  const unit = imperial ? 'lb' : 'kg'
  const conv = useCallback((kg: number) => (imperial ? kg * LB_PER_KG : kg), [imperial])
  const fmtW = useCallback((kg: number) => conv(kg).toFixed(1), [conv])

  const trend = useMemo(() => computeTrend(points), [points])
  const raw = trend.filter((p) => p.rawKg != null)
  const slopeLb = useMemo(() => trendSlopeLbPerWeek(trend), [trend])

  const currentKg = points[points.length - 1]?.weightKg ?? null
  const visible: TrendDatum[] = useMemo(() => {
    const r = RANGES.find((x) => x.value === range)
    const last = trend[trend.length - 1]
    const inRange = !r || !Number.isFinite(r.days) || !last ? trend : trend.filter((p) => p.day > last.day - r.days)
    return inRange.map((p) => ({ day: p.day, value: p.rawKg != null ? conv(p.rawKg) : null, trend: conv(p.trendKg) }))
  }, [trend, range, conv])

  const xLabel = useCallback(
    (day: number, i: number, all: ReadonlyArray<TrendDatum>) => {
      const d = new Date(day * 86_400_000)
      const n = all.length
      if (range === 'W') return WEEKDAY[d.getUTCDay()] ?? ''
      if (range === 'M') return i === 0 || i === n - 1 || i === Math.floor(n / 2) ? `${d.getUTCMonth() + 1}/${d.getUTCDate()}` : ''
      const prev = all[i - 1]
      const newMonth = !prev || new Date(prev.day * 86_400_000).getUTCMonth() !== d.getUTCMonth()
      return newMonth ? (MONTH[d.getUTCMonth()] ?? '') : ''
    },
    [range],
  )

  // The recommended range for the goal, drawn from where the trend stood up to
  // four weeks ago: where it would be now at the low and high ends of the range.
  const band: TrendBand | undefined = useMemo(() => {
    const last = visible[visible.length - 1]
    const from = last ? visible.find((p) => p.day >= last.day - BAND_DAYS) : undefined
    if (!goal || currentKg == null || !last || !from || from.day === last.day) return undefined
    const range = recommendedRateBand(goal.goalType, experience)
    const perDay = (pct: number) => ((pct / 100) * from.trend) / 7
    return {
      fromDay: from.day,
      value: from.trend,
      lowPerDay: perDay(range.lowPct),
      highPerDay: perDay(range.highPct),
      label: `Shaded area: the recommended range for your goal, ${bandText(range, currentKg, imperial)}.`,
    }
  }, [visible, goal, experience, currentKg, imperial])

  const bodyBmi = currentKg != null && heightCm != null ? bmi(currentKg, heightCm) : null
  const hasLogs = useHasRecentLogs()
  const large = useLargeText()
  // Below three weigh-ins a chart is a dot or a line between two water swings.
  const showChart = raw.length >= 3
  const empty = hasLogs === false && raw.length === 0
  // Both reads have answered at least once. They keep their last answer while they reload, so this
  // is false only before the very first paint: the page never falls back to a spinner or an empty state.
  const ready = loaded !== null && hasLogs !== null

  return (
    <>
      <ScrollScreen contentContainerStyle={styles.content}>
        {!ready ? (
          <View style={styles.loading}>
            <ActivityIndicator />
          </View>
        ) : (
          <>
            {empty ? (
              <View style={[styles.card, styles.empty, { backgroundColor: theme.bgElevated }]}>
                <Text variant="title3" weight={IOS ? '700' : '500'} align="center" accessibilityRole="header">
                  Your progress starts with one meal
                </Text>
                <Text variant="subheadline" tone="secondary" align="center">
                  Log what you eat and this page shows your protein days, calories and weight trend.
                </Text>
                <View style={styles.emptyButton}>
                  {/* The same as the "+": the camera with photo scan set up, else the ways to log. */}
                  <BigButton title="Log Your First Meal" icon="plus" area="food" onPress={() => openAddMenu()} />
                </View>
              </View>
            ) : (
              <>
                <SectionTitle title="This Week" first />
                <View style={styles.stack}>
                  {today ? (
                    <View style={[styles.card, styles.week, { backgroundColor: theme.bgElevated }]}>
                      <View style={[styles.weekHead, large && styles.weekHeadLarge]}>
                        <Text variant="subheadline" weight="600" tone="secondary" {...(large ? {} : { style: styles.flex })}>
                          Days you hit protein this week
                        </Text>
                        {/* A missed day reads "Start a new streak": no red, no count of what was lost. */}
                        {showStreak(today.prefs) ? <StreakBadge days={today.proteinStreak} /> : null}
                      </View>
                      <WeekDots solid={today.weekSolid} todayIndex={weekdayIndex(today.date)} area="protein" />
                    </View>
                  ) : null}
                  <ProteinConsistencyCard compact />
                </View>

                <SectionTitle title="Weight" />
                {showChart ? (
                  <>
                    <Segmented options={RANGES} value={range} onChange={setRange} accessibilityLabel="Time range" />
                    <View style={[styles.card, styles.chartCard, { backgroundColor: theme.bgElevated }]}>
                      <Text variant="subheadline" tone="secondary" style={{ marginBottom: 8 }}>
                        {currentKg != null ? `${fmtW(currentKg)} ${unit}` : '–'}
                        {goalKg != null ? ` · Goal ${fmtW(goalKg)} ${unit}` : ''}
                      </Text>
                      <TrendChart
                        data={visible}
                        color={theme.body}
                        unit={unit}
                        format={(v) => v.toFixed(1)}
                        xLabel={xLabel}
                        {...(band ? { band } : {})}
                      />
                      {band ? (
                        <Text variant="footnote" tone="secondary" style={{ marginTop: 8 }}>
                          {band.label}
                        </Text>
                      ) : null}
                    </View>
                  </>
                ) : (
                  <View style={[styles.card, styles.weightText, { backgroundColor: theme.bgElevated }]} accessible>
                    <Text variant="headline">
                      {currentKg != null
                        ? `${fmtW(currentKg)} ${unit} · ${raw.length} ${raw.length === 1 ? 'weigh-in' : 'weigh-ins'}`
                        : 'No weigh-ins yet'}
                    </Text>
                    <Text variant="footnote" tone="secondary">
                      {raw.length === 0
                        ? 'Log three weigh-ins to see your trend.'
                        : `Log ${3 - raw.length === 1 ? 'one' : 'two'} more to see your trend.`}
                    </Text>
                  </View>
                )}
                {/* The page's one Log Weight: a weigh-in is a daily action, so it is here in every state. */}
                <View style={styles.next}>
                  <BigButton title="Log Weight" icon="scale" area="body" onPress={() => router.push('/log-weight')} />
                </View>
                {raw.length > 0 ? (
                  <ListSection inset={false} style={styles.next}>
                    <ListRow title="All Weigh-Ins" icon="scale" iconColor={theme.body} onPress={() => router.push('/progress/weights')} />
                  </ListSection>
                ) : null}
                {showChart && goal ? (
                  <View style={styles.next}>
                    <PaceCoachCard
                      goalType={goal.goalType}
                      experience={experience}
                      weightKg={currentKg}
                      slopeKgPerWeek={slopeLb == null ? null : slopeLb / LB_PER_KG}
                      imperial={imperial}
                    />
                  </View>
                ) : null}
                {showChart ? (
                  <ListSection
                    inset={false}
                    style={styles.section}
                    title="Weight Changes"
                    footer="Measured on the trend line, not raw weigh-ins: an overnight swing is mostly water."
                  >
                    {CHANGE_WINDOWS.map((d) => (
                      <ChangeRow key={d} label={`Last ${d} Days`} change={changeOver(trend, d)} conv={conv} unit={unit} />
                    ))}
                    <ChangeRow label="All Time" change={changeOver(trend, Number.POSITIVE_INFINITY)} conv={conv} unit={unit} />
                  </ListSection>
                ) : null}

                <SectionTitle title="Weekly Review" />
                <WeeklyCard />

                <SectionTitle title="Learn" action={{ label: 'See All', onPress: () => router.push('/learn') }} />
                <LessonCards />
              </>
            )}

            {/* Last on purpose, and not for a gain goal: it tells a lifter nothing and reads as a judgement. */}
            {bodyBmi != null && goal && goal.goalType !== 'gain' ? (
              <View style={styles.next}>
                <HighlightCard
                  icon="person"
                  title="Body Mass Index"
                  tint={theme.body}
                  accessibilityLabel={`Body mass index ${bodyBmi.toFixed(1)}`}
                >
                  <Metric value={bodyBmi.toFixed(1)} size="medium" />
                  <BmiScale value={bodyBmi} />
                </HighlightCard>
              </View>
            ) : null}
          </>
        )}
      </ScrollScreen>
      <AddMenu />
      <UndoBar aboveTabBar />
    </>
  )
}

/** Change over N days, measured on the TREND rather than raw entries. */
function changeOver(trend: TrendPoint[], days: number): number | null {
  const last = trend[trend.length - 1]
  const first = trend[0]
  if (!last || !first) return null
  const target = Number.isFinite(days) ? last.day - days : first.day
  const start = [...trend].reverse().find((p) => p.day <= target) ?? first
  return last.trendKg - start.trendKg
}

function ChangeRow({
  label,
  change,
  conv,
  unit,
}: {
  label: string
  change: number | null
  conv: (kg: number) => number
  unit: string
}) {
  const v = change == null ? null : conv(change)
  const none = v == null || Math.abs(v) < 0.05
  const text = v == null ? '–' : `${v > 0 ? '+' : v < 0 ? '−' : ''}${Math.abs(v).toFixed(1)} ${unit}`
  return (
    <ListRow
      title={label}
      value={none ? (v == null ? '–' : 'No change') : `${text} · ${v > 0 ? 'up' : 'down'}`}
      accessibilityLabel={`${label}: ${none ? 'no change' : `${v > 0 ? 'up' : 'down'} ${Math.abs(v).toFixed(1)} ${unit}`}`}
    />
  )
}

/** A neutral scale: no traffic-light colours on a body measurement. */
function BmiScale({ value }: { value: number }) {
  const theme = useTheme()
  const pos = Math.max(0, Math.min(1, (value - 15) / 20))
  const marks = [18.5, 25, 30]
  const pct = (v: number) => ((v - 15) / 20) * 100
  return (
    <View style={{ marginTop: 12 }} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      <View style={[styles.scale, { backgroundColor: theme.bgSunken }]}>
        {marks.map((m) => (
          <View key={m} style={[styles.scaleMark, { left: `${pct(m)}%`, backgroundColor: theme.bg }]} />
        ))}
        <View style={[styles.scaleThumb, { left: `${pos * 100}%`, backgroundColor: theme.body, borderColor: theme.bgElevated }]} />
      </View>
      <View style={styles.scaleLabels}>
        {marks.map((m, i) => (
          <Text
            key={m}
            variant="caption2"
            tone="secondary"
            style={{ marginLeft: i === 0 ? `${pct(m)}%` : 0, width: `${pct(marks[i + 1] ?? 35) - pct(m)}%` }}
          >
            {m}
          </Text>
        ))}
      </View>
    </View>
  )
}

const styles = StyleSheet.create({
  // The same edges and rhythm as the day tabs (see DayScreen): Progress has no day header, so `top` is under the bar.
  content: { paddingHorizontal: layout.screen, paddingTop: layout.top, paddingBottom: layout.screen + ADD_MENU_CLEARANCE },
  loading: { paddingVertical: 80, alignItems: 'center' },
  card: { padding: layout.cardPadding, borderRadius: CARD_RADIUS, borderCurve: 'continuous' },
  chartCard: { marginTop: layout.cardGap },
  empty: { alignItems: 'center', gap: 6, paddingVertical: 32 },
  emptyButton: { alignSelf: 'stretch', marginTop: 12 },
  stack: { gap: layout.cardGap },
  week: { gap: 12 },
  weekHead: { flexDirection: 'row', alignItems: 'center', gap: layout.cardGap },
  // At accessibility sizes the streak goes under the title instead of squeezing it.
  weekHeadLarge: { flexDirection: 'column', alignItems: 'flex-start' },
  flex: { flex: 1 },
  // The next card in a run that is not a gap-spaced stack.
  next: { marginTop: layout.cardGap },
  // A list that starts a new group on the page.
  section: { marginTop: layout.sectionGap },
  weightText: { gap: 2 },
  scale: { height: 8, borderRadius: 4, overflow: 'visible' },
  scaleMark: { position: 'absolute', top: 0, width: 2, height: 8 },
  scaleThumb: {
    position: 'absolute',
    top: -5,
    width: 18,
    height: 18,
    marginLeft: -9,
    borderRadius: 9,
    borderWidth: 3,
  },
  // Same width as the scale, so each label's box starts exactly at its mark and wraps inside it at large text.
  scaleLabels: { flexDirection: 'row', alignItems: 'flex-start', marginTop: 6 },
})
