import { LB_PER_KG, type WeightPoint } from '@nutai/goals'
import { useEffect, useMemo, useState } from 'react'
import { Share, StyleSheet, View, type ColorValue } from 'react-native'
import { onLogChanged } from '../../data/events'
import { setting, weightHistory } from '../../data/repo'
import { usePreferences } from '../../hooks/usePreferences'
import { useTheme } from '../../theme/ThemeProvider'
import { openAddMenu } from '../../ui/add-sheet-control'
import { Button } from '../../ui/Button'
import { CARD_RADIUS, Metric } from '../../ui/Card'
import { Icon, type IconName } from '../../ui/Icon'
import { Notice } from '../../ui/Notice'
import { Text } from '../../ui/Text'
import { useLargeText } from '../../ui/useLargeText'
import { parseExperience, TRAINING_KEYS } from '../training/training-core'
import { useGame } from './game'
import { weeklyReview } from './weekly-core'

const shortDate = (date: string) => {
  const [y, m, d] = date.split('-').map(Number)
  return new Date(y!, m! - 1, d!, 12).toLocaleDateString([], { month: 'short', day: 'numeric' })
}

/**
 * Weekly review: the last 7 days, read in ten seconds. Every figure is read
 * from the log; nothing here is a grade. Inline on Progress and the body of `/weekly`.
 * Null until the first read lands.
 */
export function WeeklyCard() {
  const theme = useTheme()
  const large = useLargeText()
  const g = useGame()
  const { prefs } = usePreferences()
  const [extra, setExtra] = useState<{ weights: WeightPoint[]; experience: string } | null>(null)

  useEffect(() => {
    let alive = true
    const load = () =>
      void Promise.all([weightHistory(), setting(TRAINING_KEYS.experience)])
        .then(([weights, experience]) => {
          if (alive) setExtra({ weights, experience })
        })
        .catch(() => undefined)
    load()
    const off = onLogChanged(load)
    return () => {
      alive = false
      off()
    }
  }, [])

  const review = useMemo(
    () => (g && extra ? weeklyReview(g.history, extra.weights, { ...g.options, xpByDay: g.xpByDay, experience: parseExperience(extra.experience) }) : null),
    [g, extra],
  )

  if (!g || !review) return null

  const imperial = prefs?.units === 'imperial'
  const weight = (kg: number) => {
    const v = imperial ? kg * LB_PER_KG : kg
    return `${v > 0 ? '+' : v < 0 ? '−' : ''}${Math.abs(v).toFixed(1)}`
  }
  const unit = imperial ? 'lb' : 'kg'
  const n = (v: number) => Math.round(v).toLocaleString()
  const range = `${shortDate(review.from)} to ${shortDate(review.to)}`
  const trend = review.trendKgPerWeek

  const sentence = [
    `${review.daysLogged} ${review.daysLogged === 1 ? 'day' : 'days'} logged.`,
    review.daysLogged > 0 ? `Protein on target on ${review.proteinDays} of ${review.daysLogged}.` : null,
    trend != null ? `Weight ${trend >= 0 ? 'up' : 'down'} ${weight(Math.abs(trend)).replace(/^[+−]/, '')} ${unit} a week${review.pace?.status === 'on_pace' ? ', on pace' : ''}.` : null,
  ]
    .filter(Boolean)
    .join(' ')

  const tiles: Array<{ icon: IconName; tint: ColorValue; title: string; value: string; unit?: string; detail: string }> = [
    { icon: 'calendar', tint: theme.nutrition, title: 'Days Logged', value: String(review.daysLogged), unit: 'of 7', detail: 'Today counts' },
    {
      icon: 'muscle',
      tint: theme.protein,
      title: 'Protein Days',
      value: String(review.proteinDays),
      unit: `of ${review.daysLogged}`,
      detail: review.proteinTarget_g != null ? `Target ${n(review.proteinTarget_g)} g` : 'Days on target',
    },
    {
      icon: 'flame',
      tint: theme.nutrition,
      title: 'Average Calories',
      value: review.avgKcal != null ? n(review.avgKcal) : '–',
      unit: review.avgKcal != null ? 'kcal' : undefined,
      detail: review.avgKcal == null ? 'Needs a full logged day' : review.kcalTarget != null ? `Target ${n(review.kcalTarget)} kcal` : 'Full days only',
    },
    {
      icon: 'scale',
      tint: theme.body,
      title: 'Weight Trend',
      value: trend != null ? weight(trend) : '–',
      unit: trend != null ? `${unit} / wk` : undefined,
      detail: trend != null && review.pace ? review.pace.sentence : trend != null ? 'Smoothed trend' : 'Log two more weigh-ins to see a trend',
    },
  ]

  const share = () =>
    void Share.share({
      message: [
        `My training week, ${range}`,
        sentence,
        `Days logged: ${review.daysLogged} of 7`,
        `Protein days: ${review.proteinDays} of ${review.daysLogged}`,
        `Average calories: ${review.avgKcal != null ? `${n(review.avgKcal)} kcal` : 'not enough data'}${review.kcalTarget != null ? ` (target ${n(review.kcalTarget)})` : ''}`,
        `Weight trend: ${trend != null ? `${weight(trend)} ${unit} a week` : 'not enough weigh-ins'}`,
      ].join('\n'),
    }).catch(() => undefined)

  const empty = review.daysLogged === 0

  return (
    <View style={styles.body}>
      <View
        accessible
        accessibilityLabel={`Week of ${range}. ${empty ? review.headline : sentence}`}
        style={[styles.card, { backgroundColor: theme.bgElevated }]}
      >
        <Text variant="footnote" weight="600" tone="secondary">
          {range}
        </Text>
        <Text variant="title2" accessibilityRole="header">
          {empty ? review.headline : sentence}
        </Text>
      </View>

      {empty ? (
        <View style={styles.empty}>
          <Text variant="body" tone="secondary">
            Nothing logged in the last 7 days. That is fine: one meal today starts a new week.
          </Text>
          <Button title="Log a Meal" icon="plus" block onPress={() => openAddMenu()} />
        </View>
      ) : (
        <>
          <View style={[styles.grid, large && styles.stack]}>
            {tiles.map((t) => (
              <View
                key={t.title}
                accessible
                accessibilityLabel={`${t.title}: ${t.value === '–' ? 'no reading' : `${t.value} ${t.unit ?? ''}`}. ${t.detail}`}
                style={[styles.tile, large ? styles.tileFull : styles.tileHalf, { backgroundColor: theme.bgElevated }]}
              >
                <View style={styles.tileHead}>
                  <Icon name={t.icon} size={15} color={t.tint} />
                  <Text variant="footnote" weight="600" style={styles.flex}>
                    {t.title}
                  </Text>
                </View>
                <Metric value={t.value} {...(t.unit ? { unit: t.unit } : {})} size="small" />
                <Text variant="caption1" tone="secondary">
                  {t.detail}
                </Text>
              </View>
            ))}
          </View>

          <Notice tone="info" icon="target" title="One Thing for Next Week">
            {review.suggestion}
          </Notice>

          <Button title="Share My Week" icon="export" variant="secondary" block onPress={share} />
        </>
      )}
    </View>
  )
}

const styles = StyleSheet.create({
  body: { gap: 16 },
  card: { borderRadius: CARD_RADIUS, borderCurve: 'continuous', padding: 20, gap: 6 },
  empty: { gap: 16 },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 12 },
  stack: { flexDirection: 'column' },
  tile: { borderRadius: CARD_RADIUS, borderCurve: 'continuous', padding: 14, gap: 4 },
  tileHalf: { flexBasis: '47%', flexGrow: 1 },
  tileFull: { width: '100%' },
  tileHead: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  flex: { flex: 1 },
})
