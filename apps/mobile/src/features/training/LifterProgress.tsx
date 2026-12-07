import { useCallback, useEffect, useRef, useState } from 'react'
import { StyleSheet, View } from 'react-native'
import { classifyPace, LB_PER_KG, type Goal, type RateBand, type TrainingExperience } from '@nutai/goals'
import { onLogChanged } from '../../data/events'
import { db, localDate } from '../../data/repo'
import { useLocalDate } from '../../hooks/useToday'
import { useTheme } from '../../theme/ThemeProvider'
import { HighlightCard, Metric } from '../../ui/Card'
import { Text } from '../../ui/Text'
import { dayHistoryCore, proteinConsistency, type HistoryDay } from './progress-core'

const STRIP_DAYS = 14

const signed = (v: number, digits: number) => `${v > 0 ? '+' : v < 0 ? '−' : ''}${Math.abs(v).toFixed(digits)}`
const shortDate = (date: string) => {
  const [y, m, d] = date.split('-').map(Number)
  return new Date(y!, m! - 1, d!, 12).toLocaleDateString([], { month: 'short', day: 'numeric' })
}

/** "+0.20 to +0.40 kg/week" for a band at this body weight, in the user's unit. */
export function bandText(band: RateBand, weightKg: number, imperial: boolean): string {
  const perWeek = (pct: number) => ((pct / 100) * weightKg) * (imperial ? LB_PER_KG : 1)
  return `${signed(perWeek(band.lowPct), 2)} to ${signed(perWeek(band.highPct), 2)} ${imperial ? 'lb' : 'kg'}/week`
}

const GOAL_WORD: Record<Goal, string> = { gain: 'a lean gain', lose: 'a cut', maintain: 'maintaining' }

/**
 * Rate-of-change coach: the observed weekly change in the user's unit and as a
 * share of body weight, the recommended band for their goal, and one neutral
 * sentence reading one against the other.
 */
export function PaceCoachCard({
  goalType,
  experience,
  weightKg,
  slopeKgPerWeek,
  imperial,
}: {
  goalType: Goal
  experience: TrainingExperience
  /** Latest weigh-in. Null before the first one. */
  weightKg: number | null
  /** Slope of the smoothed trend. Null until there are enough weigh-ins. */
  slopeKgPerWeek: number | null
  imperial: boolean
}) {
  const theme = useTheme()
  const unit = imperial ? 'lb' : 'kg'
  const pace = classifyPace({ goal: goalType, experience, weightKg: weightKg ?? 0, slopeKgPerWeek })
  const slope = slopeKgPerWeek == null ? null : slopeKgPerWeek * (imperial ? LB_PER_KG : 1)

  const value = slope == null ? '–' : signed(slope, 2)
  const pctLine = pace.pctPerWeek == null ? null : `${signed(pace.pctPerWeek, 2)}% of body weight per week, measured on the trend line.`
  const recommended =
    weightKg == null
      ? null
      : `A common guide for ${GOAL_WORD[goalType]}: ${bandText(pace.band, weightKg, imperial)} (${signed(pace.band.lowPct, 2)} to ${signed(pace.band.highPct, 2)}% of body weight).`
  const convention =
    goalType === 'gain' ? `Set for ${experience} lifters. The split by experience is common coaching guidance, not a trial result.` : null

  return (
    <HighlightCard
      icon="chart"
      title="Rate of Change"
      tint={theme.body}
      accessibilityLabel={[
        `Rate of change: ${slope == null ? 'not enough weigh-ins yet' : `${value} ${unit} per week`}.`,
        pctLine,
        recommended,
        pace.sentence,
      ]
        .filter(Boolean)
        .join(' ')}
    >
      <Metric value={value} unit={`${unit}/week`} size="medium" />
      {pctLine ? (
        <Text variant="footnote" tone="secondary">
          {pctLine}
        </Text>
      ) : null}
      <Text variant="subheadline" style={styles.sentence}>
        {pace.sentence}
      </Text>
      {recommended ? (
        <Text variant="footnote" tone="secondary" style={styles.note}>
          {recommended}
        </Text>
      ) : null}
      {convention ? (
        <Text variant="footnote" tone="secondary" style={styles.note}>
          {convention}
        </Text>
      ) : null}
    </HighlightCard>
  )
}

/** The last 14 days, reloaded after every log write. */
function useLifterHistory(): { today: string; days: HistoryDay[] } | null {
  const [state, setState] = useState<{ today: string; days: HistoryDay[] } | null>(null)
  const seq = useRef(0)
  // Refreshes when the local day changes (overnight suspend, midnight while open).
  const day = useLocalDate()

  const refresh = useCallback(async () => {
    const mine = ++seq.current
    try {
      const h = await db()
      const today = localDate(Date.now())
      const days = await dayHistoryCore(h, today, STRIP_DAYS)
      if (mine === seq.current) setState({ today, days })
    } catch {
      // Keep the last good state; the next log event retries.
    }
  }, [])

  useEffect(() => {
    void refresh()
    return onLogChanged(() => void refresh())
  }, [refresh, day])

  return state
}

/** Whether anything was logged in the last 14 days; null while loading. Drives the Progress empty state. */
export function useHasRecentLogs(): boolean | null {
  const history = useLifterHistory()
  return history ? history.days.some((d) => d.logged) : null
}

/**
 * Protein eaten against target, one bar per day for the last 14 days.
 *
 * One colour, the protein identity colour: a fuller bar is simply more protein.
 * No red or green, and unlogged days are an empty slot rather than a zero.
 */
export function ProteinConsistencyCard({ compact = false }: { compact?: boolean } = {}) {
  const theme = useTheme()
  const history = useLifterHistory()
  if (!history) return null
  const { days, today } = history
  const { reached, counted } = proteinConsistency(days, today)
  if (!days.some((d) => d.logged && d.targetProtein_g != null)) return null

  const summary =
    counted === 0
      ? 'Today is the first logged day in this stretch.'
      : `Target reached on ${reached} of ${counted} logged ${counted === 1 ? 'day' : 'days'}.`
  const spoken = days
    .map((d) =>
      !d.logged
        ? `${shortDate(d.date)}: nothing logged`
        : `${shortDate(d.date)}: ${Math.round(d.protein_g)}${d.targetProtein_g != null ? ` of ${Math.round(d.targetProtein_g)}` : ''} grams`,
    )
    .join('. ')

  return (
    <HighlightCard icon="muscle" title="Protein Days" area="protein" meta={`Last ${STRIP_DAYS} days`}>
      {counted === 0 ? (
        <Text variant="subheadline">{summary}</Text>
      ) : (
        <Metric value={String(reached)} unit={`of ${counted} logged ${counted === 1 ? 'day' : 'days'} at target`} size="medium" />
      )}
      <View
        style={styles.strip}
        accessible
        accessibilityRole="image"
        accessibilityLabel={`Protein, last ${STRIP_DAYS} days. ${summary} ${spoken}.`}
      >
        {days.map((d) => {
          const share = d.logged && d.targetProtein_g ? Math.min(1, d.protein_g / d.targetProtein_g) : 0
          return (
            <View key={d.date} style={[styles.slot, { backgroundColor: theme.bgSunken }]}>
              <View
                style={{
                  height: `${share * 100}%`,
                  backgroundColor: theme.protein,
                  // A day at target is solid; a partial day is the same colour, lighter.
                  opacity: share >= 1 ? 1 : 0.5,
                }}
              />
            </View>
          )
        })}
      </View>
      <View style={styles.spread}>
        <Text variant="caption1" tone="secondary">
          {shortDate(days[0]!.date)}
        </Text>
        <Text variant="caption1" tone="secondary">
          Today
        </Text>
      </View>
      {compact ? null : (
        <Text variant="footnote" tone="secondary" style={styles.note}>
          A full bar is a day at or above your protein target. Days with nothing logged are left empty and not counted.
        </Text>
      )}
    </HighlightCard>
  )
}

const styles = StyleSheet.create({
  sentence: { marginTop: 8 },
  note: { marginTop: 6 },
  strip: { flexDirection: 'row', alignItems: 'stretch', gap: 3, height: 64, marginTop: 12 },
  slot: { flex: 1, borderRadius: 3, overflow: 'hidden', justifyContent: 'flex-end' },
  spread: { flexDirection: 'row', justifyContent: 'space-between', marginTop: 4 },
})
