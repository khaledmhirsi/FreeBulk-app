import { useCallback, useEffect } from 'react'
import { StyleSheet, View } from 'react-native'
import Animated, { useAnimatedStyle, useSharedValue, withSpring, type SharedValue } from 'react-native-reanimated'
import type { TodayState } from '../../hooks/useToday'
import { estimatesForDay } from '../../scan/estimates'
import { useMotionScale, useTheme } from '../../theme/ThemeProvider'
import { ActivityRings } from '../../ui/ActivityRings'
import { CARD_RADIUS } from '../../ui/Card'
import { Icon } from '../../ui/Icon'
import { Notice } from '../../ui/Notice'
import { StreakBadge } from '../../ui/StreakBadge'
import { Text } from '../../ui/Text'
import { useLargeText } from '../../ui/useLargeText'
import { useLogData } from '../core'
import { showStreak } from '../game'
import { recentMealsForDay } from '../../data/repo'
import { budgetNote, heroMeters, proteinMeals, type HeroMeter } from './hero-core'

const fmt = (n: number) => Math.round(n).toLocaleString()
// Critically damped with the mass stated (Reanimated 4 defaults to a heavier one): it settles in about
// a third of a second without passing the target, and a new value simply retargets it.
const SPRING = { mass: 1, damping: 26, stiffness: 170, overshootClamping: true } as const

/** 0 to 1, sprung toward `target` whenever it changes. Under Reduce Motion it is set, not moved. */
function useFill(target: number): SharedValue<number> {
  const motionScale = useMotionScale()
  const clamped = Math.max(0, Math.min(1, Number.isFinite(target) ? target : 0))
  const v = useSharedValue(motionScale === 0 ? clamped : 0)
  useEffect(() => {
    v.value = motionScale === 0 ? clamped : withSpring(clamped, SPRING)
  }, [clamped, motionScale, v])
  return v
}

const RINGS = 220
const RING_STROKE = 24
const RING_GAP = 4
// The inner ring's hole is RINGS - 4 * RING_STROKE - 2 * RING_GAP wide; the text box sits inside it.
const CENTRE_INSET = 2 * RING_STROKE + RING_GAP + 8

function Bar({ progress, color, height = 8 }: { progress: number; color: string; height?: number }) {
  const theme = useTheme()
  const fill = useFill(progress)
  // Rounded: a tiny value prints in exponent notation, which is not a valid percentage.
  const style = useAnimatedStyle(() => ({ width: `${Math.round(Math.min(1, Math.max(0, fill.value)) * 1000) / 10}%` }))
  return (
    <View style={[styles.bar, { height, borderRadius: height / 2, backgroundColor: theme.bgSunken }]}>
      <Animated.View style={[{ height, borderRadius: height / 2, backgroundColor: color }, style]} />
    </View>
  )
}

/** "112 g to go", or the success state. Success is the quiet green; nothing here is ever a warning colour. */
function Status({ meter }: { meter: HeroMeter }) {
  const theme = useTheme()
  if (!meter.caption) return null
  if (!meter.reached) {
    return (
      <Text variant="subheadline" tone="secondary" tabular>
        {meter.caption}
      </Text>
    )
  }
  return (
    <View style={styles.status}>
      <Icon name="checkCircle" size={15} color={theme.affirm} scaleWithText />
      <Text variant="subheadline" weight="600" color={theme.affirm}>
        {meter.caption}
      </Text>
    </View>
  )
}

function Macro({ label, eaten, target, color }: { label: string; eaten: number; target: number; color: string }) {
  return (
    <View style={styles.macro} accessible accessibilityLabel={`${label}: ${fmt(eaten)} of ${fmt(target)} grams${target > eaten ? `, ${fmt(target - eaten)} grams to go` : ''}`}>
      <View style={styles.spread}>
        <Text variant="footnote" weight="600" color={color}>
          {label}
        </Text>
        <Text variant="footnote" tone="secondary" rounded tabular>
          {`${fmt(eaten)} of ${fmt(target)} g`}
        </Text>
      </View>
      <Bar progress={target > 0 ? eaten / target : 0} color={color} height={6} />
    </View>
  )
}

/** "Protein meals: 2 of 4" with four small dots. Quiet: no colour change when it is low. */
function ProteinMeals({ meals }: { meals: Array<{ protein_g: number }> }) {
  const theme = useTheme()
  // shortcut: body weight is not in TodayState, so the minimum is the 20 g floor; pass bodyWeightKg once it is.
  const pm = proteinMeals({ meals })
  return (
    <View style={styles.proteinMeals} accessible accessibilityLabel={`${pm.text}. ${pm.spoken}`}>
      <View style={styles.dots}>
        {Array.from({ length: pm.target }, (_, i) => (
          <View
            key={i}
            style={[styles.dot, { borderColor: theme.protein }, i < pm.count && { backgroundColor: theme.protein }]}
          />
        ))}
      </View>
      <Text variant="caption1" tone="secondary" tabular>
        {pm.text}
      </Text>
    </View>
  )
}

/**
 * The day at a glance: protein (outer) and calorie (inner) rings with the lead number in the
 * centre, the other meter on one line under it, then carbs and fat. `todayEmphasis` picks the
 * lead: protein grams eaten, or calories left. Every number is the day's log against the day's
 * target; anything that qualifies a number sits directly under it.
 */
export function Hero({ state }: { state: TodayState }) {
  const theme = useTheme()
  const large = useLargeText()
  const { totals, goal, budget, date } = state
  const estimates = useLogData(
    useCallback(() => estimatesForDay(date), [date]),
    0,
  )
  const meals = useLogData(
    useCallback(() => recentMealsForDay(date), [date]),
    [],
  )

  if (!goal || !budget) {
    return (
      <View style={[styles.card, { backgroundColor: theme.bgElevated }]}>
        <Text variant="headline">No plan yet</Text>
        <Text variant="subheadline" tone="secondary">
          Finish setting up your plan to see your daily protein and calorie targets.
        </Text>
      </View>
    )
  }

  const { lead, second } = heroMeters({
    goalType: goal.goalType,
    emphasis: state.prefs.todayEmphasis,
    isToday: state.isToday,
    kcal: totals.kcal,
    targetKcal: budget.targetKcal,
    protein_g: totals.protein_g,
    proteinTarget_g: goal.protein_g,
  })
  const colorOf = (m: HeroMeter) => (m.key === 'protein' ? theme.protein : theme.nutrition)
  const [protein, calories] = lead.key === 'protein' ? [lead, second] : [second, lead]
  // The centre follows the lead: protein grams eaten, or calories left (over, past the target).
  const big = lead.key === 'protein' ? lead.eaten : lead.target - lead.eaten
  const unit = lead.key === 'protein' ? `of ${fmt(lead.target)} g protein` : big >= 0 ? 'kcal left' : 'kcal over'
  const when = state.isToday
    ? 'Today'
    : new Date(`${date}T12:00:00`).toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' })

  const notes: Array<{ text: string; spoken?: string }> = []
  const note = budgetNote(budget)
  if (note) notes.push({ text: note })
  if (estimates > 0) notes.push({ text: `Includes ${estimates} ${estimates === 1 ? 'estimate' : 'estimates'}` })

  return (
    <View style={[styles.card, { backgroundColor: theme.bgElevated }]}>
      <View style={styles.header}>
        <Text variant="subheadline" weight="600" tone="secondary">
          {when}
        </Text>
        {state.isToday && showStreak(state.prefs) ? <StreakBadge days={state.proteinStreak} /> : null}
      </View>

      <View style={styles.lead} accessible accessibilityLabel={`${when}. ${lead.spoken} ${second.spoken}`}>
        {/* Protein outside, calories inside, whichever one leads the numbers. */}
        <View importantForAccessibility="no-hide-descendants">
          <ActivityRings
            rings={[protein, calories].map((m) => ({ key: m.key, progress: m.progress, color: colorOf(m) }))}
            size={RINGS}
            thickness={RING_STROKE}
            gap={RING_GAP}
            accessibilityLabel={lead.spoken}
          />
          {/* Capped: it has to fit inside the rings. The same numbers are spoken in full. */}
          <View style={styles.centre} pointerEvents="none">
            <Text variant="largeTitle" weight="800" rounded tabular numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.6} maxFontSizeMultiplier={1.2}>
              {fmt(Math.abs(big))}
            </Text>
            <Text variant="caption1" weight="600" tone="secondary" numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.7} maxFontSizeMultiplier={1.2}>
              {unit}
            </Text>
          </View>
        </View>
        <Status meter={lead} />
        <View style={styles.second}>
          <View style={[styles.key, { backgroundColor: colorOf(second) }]} />
          <Text variant="subheadline" tone="secondary" rounded tabular>
            <Text variant="subheadline" weight="600">
              {second.label}
            </Text>
            {` ${fmt(second.eaten)} of ${fmt(second.target)} ${second.unit}`}
          </Text>
        </View>
      </View>

      <View style={[styles.macros, large && styles.macrosLarge]}>
        <Macro label="Carbs" eaten={totals.carbs_g} target={goal.carbs_g} color={theme.carbs} />
        <Macro label="Fat" eaten={totals.fat_g} target={goal.fat_g} color={theme.fat} />
      </View>

      {state.isToday && goal.protein_g > 0 ? <ProteinMeals meals={meals} /> : null}

      {notes.length > 0 ? (
        <View style={styles.notes}>
          {notes.map((note) => (
            <Text key={note.text} variant="caption1" tone="secondary" {...(note.spoken ? { accessibilityLabel: note.spoken } : {})}>
              {note.text}
            </Text>
          ))}
        </View>
      ) : null}

      {totals.pendingCount > 0 ? (
        <Notice tone="uncertain" icon="clock" style={styles.pending}>
          {`${totals.pendingCount} ${totals.pendingCount === 1 ? 'scan is' : 'scans are'} still being analysed and not counted yet.`}
        </Notice>
      ) : null}
    </View>
  )
}

const styles = StyleSheet.create({
  card: { borderRadius: CARD_RADIUS, borderCurve: 'continuous', padding: 16, gap: 4 },
  header: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 8, minHeight: 34 },
  lead: { alignItems: 'center', gap: 6, marginTop: 4 },
  // The square inside the inner ring, inset so the text clears its stroke.
  centre: {
    position: 'absolute',
    left: CENTRE_INSET,
    right: CENTRE_INSET,
    top: CENTRE_INSET,
    bottom: CENTRE_INSET,
    alignItems: 'center',
    justifyContent: 'center',
  },
  second: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'center', gap: 6 },
  key: { width: 10, height: 10, borderRadius: 5 },
  status: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  spread: { flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' },
  bar: { overflow: 'hidden', marginVertical: 5 },
  macros: { flexDirection: 'row', gap: 16, marginTop: 8 },
  macrosLarge: { flexDirection: 'column', gap: 10 },
  macro: { flex: 1 },
  proteinMeals: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 10 },
  dots: { flexDirection: 'row', gap: 4 },
  dot: { width: 7, height: 7, borderRadius: 3.5, borderWidth: 1 },
  notes: { marginTop: 6, gap: 2 },
  pending: { marginTop: 10 },
})
