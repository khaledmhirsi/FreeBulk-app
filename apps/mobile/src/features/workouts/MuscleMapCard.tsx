import { useEffect, useMemo, useRef, useState } from 'react'
import { Platform, Pressable, ScrollView, StyleSheet, View } from 'react-native'
import { useTheme } from '../../theme/ThemeProvider'
import { MIN_TAP_TARGET, palette } from '../../theme/tokens'
import { CARD_RADIUS } from '../../ui/Card'
import { ChunkyButton } from '../../ui/ChunkyButton'
import { Icon } from '../../ui/Icon'
import { Segmented } from '../../ui/Segmented'
import { Text } from '../../ui/Text'
import { regionBottom } from './body-hit-core'
import { BodyMap, TAG_STRIP } from './BodyMap'
import { MapSheet } from './MapSheet'
import { FIRST_SCREEN, replayDays, sheetShows, type MapMode, type mapCardState } from './map-card-core'
import { ago, lastStep, setsText, weekLifts, weekSets, weekStep, type MuscleHistory, type RegionSets, type Step } from './muscle-map-core'
import { REGIONS, REGION_NAMES, type CustomMuscles, type Region } from './muscles'

const IOS = Platform.OS === 'ios'
const FIGURES = FIRST_SCREEN[IOS ? 'ios' : 'android'].figures
const INFO = IOS ? 32 : 40
const MODES = [
  { value: 'last', label: 'Last trained' },
  { value: 'week', label: 'Week' },
] as const
const DAY_LETTERS = 'MTWTFSS'
const DAY_NAMES = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday']
const PLAY_STEP_MS = 400
const CHIP = 34

export interface MuscleMapCardProps {
  /** The real today: steps count from it, whatever day the strip shows. */
  today: string
  /** Lift days with the open workout folded in, for a muscle's sheet. */
  history: MuscleHistory
  custom: CustomMuscles
  /** Effective sets per day, the open workout folded in. */
  eff: Map<string, RegionSets>
  since: Record<Region, number | null>
  mode: MapMode
  onModeChange: (mode: MapMode) => void
  state: ReturnType<typeof mapCardState>
  isolated: Region | null
  /** A muscle tapped, with its lowest point in window y so the page can keep it above the sheet; null clears. */
  onIsolate: (tap: { region: Region; bottom: number } | null) => void
  /** Start, Pick my own and Train This; null on a past day; 'loading' holds their place until the data is read. */
  actions: { onStart: () => void; onPickOwn: () => void; onTrain: (region: Region) => void } | 'loading' | null
  /** After the card's sheet has fully closed: the moment another modal can be presented. */
  onSheetDismissed: () => void
}

/**
 * The Workouts tab's body map: Last trained or this Week's sets, with Start under it. Its height never changes
 * between modes, while a muscle is isolated or while the week replays: the slot under Start holds Pick my own
 * (Last trained) or the week replay (Week).
 */
export function MuscleMapCard({ today, history, custom, eff, since, mode, onModeChange, state, isolated, onIsolate, actions, onSheetDismissed }: MuscleMapCardProps) {
  const theme = useTheme()
  const [info, setInfo] = useState(false)
  // The day the replay has painted to; null when not playing (painted to today).
  const [playDay, setPlayDay] = useState<number | null>(null)
  const timer = useRef<ReturnType<typeof setInterval> | null>(null)
  const figures = useRef<View>(null)
  const sheet = sheetShows(isolated, info)
  const closeSheet = () => {
    setInfo(false)
    onIsolate(null)
  }

  const stop = () => {
    clearInterval(timer.current ?? undefined)
    timer.current = null
    setPlayDay(null)
  }
  // A mode switch stops the replay; leaving clears its timer.
  useEffect(
    () => () => {
      clearInterval(timer.current ?? undefined)
      timer.current = null
      setPlayDay(null)
    },
    [mode],
  )

  const play = () => {
    stop()
    const days = replayDays(today)
    let i = 0
    setPlayDay(days[0]!)
    timer.current = setInterval(() => {
      i++
      if (i >= days.length) stop()
      else setPlayDay(days[i]!)
    }, PLAY_STEP_MS)
  }

  const week = useMemo(() => (mode === 'week' ? weekSets(eff, today, playDay ?? undefined) : null), [mode, eff, today, playDay])
  const steps = useMemo(
    () => Object.fromEntries(REGIONS.map((r) => [r, week ? weekStep(week[r] ?? 0) : lastStep(since[r])])) as Record<Region, Step>,
    [week, since],
  )
  const blink = useMemo(() => new Set(state.blink), [state.blink])
  const tag = isolated
    ? { text: `${REGION_NAMES[isolated]} · ${week ? `${setsText(week[isolated] ?? 0)} this week` : ago(since[isolated])}`, checked: false }
    : null

  const onTap = (region: Region) => {
    if (region === isolated) return onIsolate(null)
    figures.current?.measureInWindow((_x, y) => onIsolate({ region, bottom: y + TAG_STRIP + regionBottom(region, { height: FIGURES }) }))
  }

  const todayIndex = replayDays(today).length - 1
  const painted = playDay ?? todayIndex

  return (
    // No overflow hidden: it would cut the body map's 24 pt side tap slop.
    <View style={[styles.card, { backgroundColor: theme.card }]}>
      <View style={styles.top}>
        <Segmented options={MODES} value={mode} onChange={onModeChange} accessibilityLabel="Map mode" style={styles.segmented} />
        <Pressable
          onPress={() => {
            // One sheet: the info takes the muscle sheet's place (iOS would not present a second one).
            onIsolate(null)
            setInfo(true)
          }}
          accessibilityRole="button"
          accessibilityLabel="How this is counted"
          hitSlop={Math.max(0, (MIN_TAP_TARGET - INFO) / 2)}
          style={({ pressed }) => [styles.info, { backgroundColor: theme.bg }, pressed ? styles.pressed : null]}
        >
          <Icon name="info" size={18} color={theme.textMuted} />
        </Pressable>
      </View>
      <View ref={figures} style={styles.center}>
        <BodyMap
          height={FIGURES}
          steps={steps}
          isolated={isolated}
          tag={tag}
          blink={blink}
          onTap={onTap}
          accessibilityLabel={
            mode === 'week' ? 'Body map. Colour shows sets this week for each muscle.' : 'Body map. Colour shows days since each muscle was trained.'
          }
        />
      </View>
      <MapLegend mode={mode} />
      {state.emptyLine ? (
        <Text variant="subheadline" tone="secondary" align="center" style={styles.empty}>
          {state.emptyLine}
        </Text>
      ) : null}
      {actions === 'loading' ? (
        <View style={[styles.actions, styles.holding]} />
      ) : (
        <View style={styles.actions}>
          {actions ? <ChunkyButton title={state.startTitle} accessibilityLabel={state.startLabel} onPress={actions.onStart} /> : null}
          {/* Reserved in every state, so switching modes, isolating and playing move nothing. */}
          <View style={styles.slot}>
            {mode === 'week' ? (
              <View style={styles.replay}>
                {/* Progress marks, not buttons: which days the body shows. */}
                <View style={styles.chips} accessible accessibilityLabel={`Week replay, painted to ${DAY_NAMES[painted]}`}>
                  {[...DAY_LETTERS].map((letter, i) => (
                    <View
                      key={i}
                      style={[
                        styles.chip,
                        { backgroundColor: i === painted ? theme.text : theme.bg },
                        i > painted ? styles.later : null,
                      ]}
                    >
                      <Text variant="footnote" weight="700" color={i === painted ? theme.bgElevated : theme.textMuted} maxFontSizeMultiplier={1.3}>
                        {letter}
                      </Text>
                    </View>
                  ))}
                </View>
                {/* Muscle red is allowed here: the play button belongs to the body's colours (red rule). */}
                <Pressable
                  onPress={play}
                  accessibilityRole="button"
                  accessibilityLabel="Play the week"
                  style={({ pressed }) => [styles.play, { backgroundColor: theme.muscle.ramp[3] }, pressed ? styles.pressed : null]}
                >
                  <Icon name="play" size={18} color={palette.white} />
                </Pressable>
              </View>
            ) : actions && state.showPickOwn ? (
              <Pressable
                onPress={actions.onPickOwn}
                accessibilityRole="button"
                style={({ pressed }) => [styles.link, pressed ? styles.pressed : null]}
              >
                <Text variant="headline" color={theme.link}>
                  Pick my own
                </Text>
              </Pressable>
            ) : null}
          </View>
        </View>
      )}

      <MapSheet
        open={sheet !== null}
        onClose={closeSheet}
        clear={sheet === 'muscle'}
        onDismissed={onSheetDismissed}
      >
        {sheet === 'info' ? (
          <InfoSheet onClose={closeSheet} />
        ) : isolated ? (
          <MuscleSheet
            region={isolated}
            since={since[isolated]}
            lifts={weekLifts(history, isolated, today, custom)}
            onClose={closeSheet}
            {...(actions && actions !== 'loading' ? { onTrain: () => actions.onTrain(isolated) } : {})}
          />
        ) : (
          <View />
        )}
      </MapSheet>
    </View>
  )
}

function SheetHead({ title, onClose }: { title: string; onClose: () => void }) {
  const theme = useTheme()
  return (
    <View style={styles.head}>
      <Text variant="title3" accessibilityRole="header" style={styles.flex}>
        {title}
      </Text>
      <Pressable
        onPress={onClose}
        accessibilityRole="button"
        accessibilityLabel="Close"
        style={({ pressed }) => [styles.close, pressed ? styles.pressed : null]}
      >
        <Icon name="close" size={18} color={theme.textMuted} />
      </Pressable>
    </View>
  )
}

/** A muscle's sets this week by lift, helpers as a half, and Train This. */
function MuscleSheet({
  region,
  since,
  lifts,
  onClose,
  onTrain,
}: {
  region: Region
  since: number | null
  lifts: { text: string; sets: number }[]
  onClose: () => void
  onTrain?: () => void
}) {
  const theme = useTheme()
  const total = lifts.reduce((sum, l) => sum + l.sets, 0)
  return (
    <View style={styles.flex}>
      <SheetHead title={REGION_NAMES[region]} onClose={onClose} />
      <Text variant="subheadline" tone="secondary">
        {since === null ? 'Not trained yet' : `Last trained ${ago(since)}`}
      </Text>
      <ScrollView style={styles.flex} contentContainerStyle={styles.list}>
        {lifts.length === 0 ? (
          <Text variant="callout">No sets this week.</Text>
        ) : (
          lifts.map((l) => (
            <Text key={l.text} variant="callout" style={[styles.row, { borderBottomColor: theme.border }]}>
              {l.text}
            </Text>
          ))
        )}
        {lifts.length > 0 ? (
          <Text variant="headline" style={styles.total}>
            {`${setsText(total)} this week`}
          </Text>
        ) : null}
      </ScrollView>
      {onTrain ? (
        <View style={styles.train}>
          <ChunkyButton title="Train This" onPress={onTrain} />
        </View>
      ) : null}
    </View>
  )
}

/** The spec's "How this is counted" (workouts.html 317-320). */
function InfoSheet({ onClose }: { onClose: () => void }) {
  return (
    <View style={styles.flex}>
      <SheetHead title="How this is counted" onClose={onClose} />
      <ScrollView style={styles.flex} contentContainerStyle={styles.list}>
        <Text variant="callout" style={styles.para}>
          A set counts 1 for the main muscle and ½ for each helper. A muscle counts as trained on a day with 2 or more.
        </Text>
        <Text variant="callout" style={styles.para}>
          <Text variant="callout" weight="700">
            Last trained:
          </Text>{' '}
          the shade steps down with the days since: today or yesterday, 2 days, 3 days, 4-6 days, 7-13 days. After 14 days it is unfilled.
        </Text>
        <Text variant="callout" style={styles.para}>
          <Text variant="callout" weight="700">
            Week:
          </Text>{' '}
          sets this week, Monday to today: 1-3, 4-6, 7-9, 10-14, 15+.
        </Text>
        <Text variant="subheadline" tone="secondary">
          A convention, not a medical measure.
        </Text>
      </ScrollView>
    </View>
  )
}

/** The ramp between its two words: Last trained runs darkest first, Week lightest first. */
export function MapLegend({ mode }: { mode: MapMode }) {
  const theme = useTheme()
  const week = mode === 'week'
  return (
    <View
      style={styles.legend}
      accessible
      accessibilityLabel={week ? 'Lightest red is 1 to 3 sets. Darkest red is 15 or more sets.' : 'Darkest red is just trained. No colour is rested.'}
    >
      <Text variant="footnote" tone="secondary">
        {week ? '1-3 sets' : 'Just trained'}
      </Text>
      <View style={styles.swatches}>
        {(week ? [0, 1, 2, 3, 4] : [4, 3, 2, 1, 0]).map((i) => (
          <View key={i} style={[styles.swatch, { backgroundColor: theme.muscle.ramp[i] }]} />
        ))}
      </View>
      <Text variant="footnote" tone="secondary">
        {week ? '15+ sets' : 'Rested'}
      </Text>
    </View>
  )
}

const styles = StyleSheet.create({
  card: { borderRadius: CARD_RADIUS, borderCurve: 'continuous', paddingTop: 12, paddingBottom: 14, paddingHorizontal: 12 },
  top: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  segmented: { flex: 1 },
  info: { width: INFO, height: INFO, borderRadius: INFO / 2, alignItems: 'center', justifyContent: 'center' },
  center: { alignItems: 'center' },
  legend: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'center', gap: 6, marginTop: 6, paddingHorizontal: 12 },
  swatches: { flexDirection: 'row', gap: 3 },
  swatch: { width: 14, height: 10, borderRadius: 3 },
  empty: { marginTop: 8 },
  actions: { marginTop: 10, gap: 2 },
  // Start (ChunkyButton fill + its 4 pt edge) + the 2 pt gap + the slot, as FIRST_SCREEN counts them.
  holding: { height: Math.max(54, MIN_TAP_TARGET) + 4 + 2 + MIN_TAP_TARGET },
  slot: { height: MIN_TAP_TARGET, justifyContent: 'center' },
  link: { minHeight: MIN_TAP_TARGET, alignItems: 'center', justifyContent: 'center' },
  replay: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6 },
  chips: { flexDirection: 'row', gap: 6 },
  chip: { width: CHIP, height: CHIP, borderRadius: CHIP / 2, alignItems: 'center', justifyContent: 'center' },
  later: { opacity: 0.45 },
  play: { width: MIN_TAP_TARGET, height: MIN_TAP_TARGET, borderRadius: MIN_TAP_TARGET / 2, alignItems: 'center', justifyContent: 'center' },
  pressed: { opacity: 0.5 },
  flex: { flex: 1 },
  head: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  close: { width: MIN_TAP_TARGET, height: MIN_TAP_TARGET, alignItems: 'center', justifyContent: 'center', marginRight: -12 },
  list: { paddingVertical: 8 },
  row: { paddingVertical: 9, borderBottomWidth: StyleSheet.hairlineWidth },
  total: { marginTop: 10 },
  train: { paddingTop: 8, paddingBottom: 16 },
  para: { marginBottom: 10 },
})
