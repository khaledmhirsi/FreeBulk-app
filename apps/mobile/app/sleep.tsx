import { useEffect, useRef, useState } from 'react'
import { StyleSheet, View } from 'react-native'
import { noonOf } from '../src/features/home'
import {
  averageMinutes,
  deleteSleep,
  formatClock,
  formatDuration,
  FULL_NIGHT_MIN,
  setSleep,
  sleepBars,
  SleepDial,
  useRecentSleep,
  useSleep,
} from '../src/features/sleep'
import { useSelectedDay } from '../src/hooks/useSelectedDay'
import { areaColor } from '../src/theme/area'
import { useTheme } from '../src/theme/ThemeProvider'
import { BigButton } from '../src/ui/BigButton'
import { Button } from '../src/ui/Button'
import { CARD_RADIUS, HighlightCard } from '../src/ui/Card'
import { Icon } from '../src/ui/Icon'
import { ListRow, ListSection } from '../src/ui/List'
import { ScrollScreen } from '../src/ui/ScrollScreen'
import { SheetActions } from '../src/ui/SheetActions'
import { Text } from '../src/ui/Text'
import { showUndo, UndoBar } from '../src/ui/UndoBar'
import { closeModal } from '../src/ui/useCloseModal'

/** Where the dial starts on a night with nothing saved: 23:00 to 07:00. */
const UNSET = { bedMin: 23 * 60, wakeMin: 7 * 60 }
const CHART_H = 120
/** The top of the chart's scale. The line sits where a bar turns full indigo. */
const CHART_TOP_MIN = 10 * 60
const CHART_LINE_MIN = FULL_NIGHT_MIN
/** A night under the line is a lighter indigo, not a warning colour. */
const SOFT_BAR_OPACITY = 0.6
/** Room on the right for the line's label, so no bar sits under it. */
const CHART_GUTTER = 30

/** The seven nights ending on `date`, as bars: full indigo from 7 h, soft under it, an empty slot with no entry. */
function LastSevenNights({ date, nights }: { date: string; nights: number[] }) {
  const theme = useTheme()
  const indigo = areaColor(theme, 'sleep')
  const bars = sleepBars(date, nights)
  const average = averageMinutes(nights)
  const summary = average != null ? `Average ${formatDuration(average)}` : 'No sleep logged yet'
  const spoken = bars
    .map((bar) => `${noonOf(bar.date).toLocaleDateString([], { weekday: 'long' })}: ${bar.level === 'none' ? 'No entry' : formatDuration(bar.minutes)}`)
    .join('. ')
  return (
    <HighlightCard icon="bars" title="Last 7 Nights" area="sleep" accessibilityLabel={`Last 7 nights. ${summary}. ${spoken}`}>
      <View style={styles.chart}>
        <View style={[styles.line, { bottom: (CHART_LINE_MIN / CHART_TOP_MIN) * CHART_H, backgroundColor: theme.border }]} />
        <Text variant="caption2" tone="tertiary" maxFontSizeMultiplier={1.3} style={styles.lineLabel}>
          {`${CHART_LINE_MIN / 60} h`}
        </Text>
        {bars.map((bar) => (
          <View key={bar.date} style={styles.col}>
            {bar.level === 'none' ? (
              // A night with no entry keeps its place as a hollow grey slot: a logged night is always solid indigo.
              <View style={[styles.bar, styles.stub, { borderColor: theme.textFaint }]} />
            ) : (
              <View
                style={[
                  styles.bar,
                  {
                    height: Math.max(6, Math.min(1, bar.minutes / CHART_TOP_MIN) * CHART_H),
                    backgroundColor: indigo,
                    opacity: bar.level === 'full' ? 1 : SOFT_BAR_OPACITY,
                  },
                ]}
              />
            )}
          </View>
        ))}
      </View>
      <View style={styles.days}>
        {bars.map((bar) => (
          <Text key={bar.date} variant="caption2" weight="600" tone="secondary" align="center" maxFontSizeMultiplier={1.3} style={styles.day}>
            {bar.day}
          </Text>
        ))}
      </View>
      <Text variant="subheadline" tone="secondary" tabular style={styles.summary}>
        {summary}
      </Text>
    </HighlightCard>
  )
}

/**
 * Sleep for the selected day: the night that ended on it, set on a dial. Nothing is written until
 * the dial is released, and there is no score: the screen says how long, not how well.
 */
export default function Sleep() {
  const theme = useTheme()
  const { today, date } = useSelectedDay()
  const stored = useSleep(date)
  const nights = useRecentSleep(date)

  // What the finger set that the stored night has not caught up with yet.
  const [local, setLocal] = useState<{ bedMin: number; wakeMin: number } | null>(null)
  const dragging = useRef(false)
  // Every write reloads the night: once it has, the stored night is the truth again. Never under the finger.
  useEffect(() => {
    if (!dragging.current) setLocal(null)
  }, [stored, date])

  if (stored === undefined || !nights) return <SheetActions cancel={{ label: 'Close', onPress: () => closeModal() }} />

  const night = local ?? stored ?? UNSET
  const unset = !local && !stored

  const save = (bedMin: number, wakeMin: number) => {
    dragging.current = false
    setLocal({ bedMin, wakeMin })
    setSleep(date, bedMin, wakeMin).catch(() => {
      setLocal(null)
      showUndo('Couldn’t save your sleep. Nothing changed.')
    })
  }
  // Undo instead of a confirmation: the night comes back exactly as it was.
  const clear = () => {
    if (!stored) return
    const { bedMin, wakeMin } = stored
    deleteSleep(date).then(
      () => showUndo('Cleared this night', () => void setSleep(date, bedMin, wakeMin).catch(() => showUndo('Couldn’t restore this night.'))),
      () => showUndo('Couldn’t clear this night. Nothing changed.'),
    )
  }

  const title =
    date === today ? 'Last Night' : `Woke Up ${noonOf(date).toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' })}`

  return (
    <>
      <SheetActions cancel={{ label: 'Close', onPress: () => closeModal() }} />
      <ScrollScreen>
        <View style={styles.body}>
          <View style={[styles.card, { backgroundColor: theme.bgElevated }]}>
            <View style={styles.header}>
              <Icon name="moon" size={16} color={theme.indigo} weight="semibold" scaleWithText />
              <Text variant="subheadline" weight="600" accessibilityRole="header">
                {title}
              </Text>
            </View>
            <View style={styles.dial}>
              <SleepDial
                bedMin={night.bedMin}
                wakeMin={night.wakeMin}
                muted={unset}
                onDrag={(bedMin, wakeMin) => {
                  dragging.current = true
                  setLocal({ bedMin, wakeMin })
                }}
                onRelease={save}
                onCancel={() => {
                  dragging.current = false
                  setLocal(null)
                }}
              />
            </View>
          </View>

          {/* To read, not to tap: the dial is the one control in this version. */}
          <ListSection inset={false} style={styles.rows}>
            <ListRow
              title="Bedtime"
              icon="moon"
              iconColor={theme.indigo}
              value={unset ? 'Not set' : formatClock(night.bedMin)}
              accessibilityLabel={`Bedtime, ${unset ? 'not set' : formatClock(night.bedMin)}`}
            />
            <ListRow
              title="Wake Time"
              icon="sun"
              iconColor={theme.indigo}
              value={unset ? 'Not set' : formatClock(night.wakeMin)}
              accessibilityLabel={`Wake Time, ${unset ? 'not set' : formatClock(night.wakeMin)}`}
            />
          </ListSection>

          <LastSevenNights date={date} nights={nights} />

          {/* Each release of the dial already saved the night: Done only closes. */}
          <BigButton title="Done" area="sleep" onPress={() => closeModal()} />

          {stored ? <Button title="Clear This Night" variant="destructive" onPress={clear} style={styles.clear} /> : null}
        </View>
      </ScrollScreen>
      <UndoBar />
    </>
  )
}

const styles = StyleSheet.create({
  body: { paddingHorizontal: 16, paddingTop: 8, gap: 16 },
  card: { borderRadius: CARD_RADIUS, borderCurve: 'continuous', padding: 16, gap: 12 },
  header: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  dial: { alignItems: 'center' },
  rows: { marginTop: 0 },
  chart: { height: CHART_H, flexDirection: 'row', alignItems: 'flex-end', gap: 8, paddingRight: CHART_GUTTER },
  line: { position: 'absolute', left: 0, right: CHART_GUTTER, height: StyleSheet.hairlineWidth },
  lineLabel: { position: 'absolute', right: 0, bottom: (CHART_LINE_MIN / CHART_TOP_MIN) * CHART_H - 7 },
  col: { flex: 1, alignItems: 'center' },
  bar: { alignSelf: 'stretch', borderRadius: 6, borderCurve: 'continuous' },
  stub: { height: 8, borderWidth: 1.5 },
  day: { flex: 1 },
  days: { flexDirection: 'row', gap: 8, paddingRight: CHART_GUTTER, marginTop: 6 },
  summary: { marginTop: 10 },
  clear: { alignSelf: 'center' },
})
