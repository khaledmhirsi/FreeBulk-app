import { useState } from 'react'
import { AccessibilityInfo, StyleSheet, View } from 'react-native'
import type { TodayState } from '../../hooks/useToday'
import { areaColor } from '../../theme/area'
import { useTheme } from '../../theme/ThemeProvider'
import { Button } from '../../ui/Button'
import { CARD_RADIUS } from '../../ui/Card'
import { haptics } from '../../ui/haptics'
import { Icon } from '../../ui/Icon'
import { Text } from '../../ui/Text'
import { useLargeText } from '../../ui/useLargeText'
import { WATER_GLASS_ML } from '../game'
import type { HeroMeter } from '../home/hero-core'
import { useWaterDay } from '../home/water'
import { playDing } from './ding'
import { foodSummary } from './food-summary-core'
import { WaterBurst } from './WaterBurst'

const fmt = (n: number) => Math.round(n).toLocaleString()
/** Holds an empty line's height, so a line with nothing to say still takes its place. */
const EMPTY = '\u00a0'

/**
 * Tall enough for every line at the default text size, the budget note on two lines included, plus
 * 16 pt of slack, so the card is one height on every day and the meals under it never move. Water
 * sits at the bottom of it.
 */
export const SUMMARY_MIN_HEIGHT = 264

function Bar({ progress, color, height }: { progress: number; color: string; height: number }) {
  const theme = useTheme()
  const pct = Math.round(Math.min(1, Math.max(0, Number.isFinite(progress) ? progress : 0)) * 1000) / 10
  return (
    <View style={[styles.bar, { height, borderRadius: height / 2, backgroundColor: theme.bgSunken }]}>
      <View style={{ width: `${pct}%`, height, borderRadius: height / 2, backgroundColor: color }} />
    </View>
  )
}

/**
 * The day on Food in three lines, from the same core as Home's hero: the lead meter, the other one with
 * the budget note, then water with its two glass buttons. Every line is always drawn, so switching days
 * never changes the card's height. The glass buttons log to the day on screen.
 */
export function DaySummary({ state, date, waterGoalMl }: { state: TodayState; date: string; waterGoalMl: number }) {
  const theme = useTheme()
  const large = useLargeText()
  const { meters, note, pending } = foodSummary(state)
  const colorOf = (m: HeroMeter) => (m.key === 'protein' ? theme.protein : theme.nutrition)
  // At the default text size a row never wraps (its caption shrinks, then truncates; the meter is spoken
  // in full), so a caption that is there today and empty on a past day cannot change the card's height.
  const row = [styles.spread, large && styles.wrap]
  const fit = large ? {} : ({ numberOfLines: 1, adjustsFontSizeToFit: true, minimumFontScale: 0.8, style: styles.shrink } as const)

  return (
    <View style={[styles.card, { backgroundColor: theme.bgElevated }]}>
      {meters ? (
        <>
          <View accessible accessibilityLabel={`${meters.lead.spoken}${pending > 0 ? ` Plus ${pending} analysing.` : ''}`}>
            <View style={row}>
              <Text variant="subheadline" weight="600">
                {meters.lead.label}
              </Text>
              <Text variant="subheadline" tone="secondary" tabular {...fit}>
                {meters.lead.caption || EMPTY}
              </Text>
            </View>
            <View style={[styles.numeral, large && styles.wrap]}>
              <Text variant="largeTitle" weight="700" rounded tabular color={colorOf(meters.lead)}>
                {fmt(meters.lead.eaten)}
              </Text>
              <Text variant="subheadline" tone="secondary" rounded tabular>
                {`/ ${fmt(meters.lead.target)} ${meters.lead.unit}`}
              </Text>
              {pending > 0 ? (
                <Text variant="subheadline" weight="600" color={theme.uncertain} tabular {...fit}>
                  {`+ ${pending} analysing`}
                </Text>
              ) : null}
            </View>
            <Bar progress={meters.lead.progress} color={colorOf(meters.lead)} height={8} />
          </View>

          <View accessible accessibilityLabel={`${meters.second.spoken}${note ? ` ${note}.` : ''}`}>
            <View style={row}>
              <Text variant="subheadline" tone="secondary" rounded tabular numberOfLines={large ? undefined : 1}>
                <Text variant="subheadline" weight="600">
                  {meters.second.label}
                </Text>
                {` ${fmt(meters.second.eaten)} / ${fmt(meters.second.target)} ${meters.second.unit}`}
              </Text>
              <Text variant="subheadline" tone="secondary" tabular {...fit}>
                {meters.second.caption || EMPTY}
              </Text>
            </View>
            <Bar progress={meters.second.progress} color={colorOf(meters.second)} height={4} />
            <Text variant="caption1" tone="secondary">
              {note ?? EMPTY}
            </Text>
          </View>
        </>
      ) : (
        <View>
          <Text variant="headline">No plan yet</Text>
          <Text variant="subheadline" tone="secondary">
            Finish setting up your plan to see your daily protein and calories.
          </Text>
        </View>
      )}

      <WaterLine state={state} date={date} goal={waterGoalMl} large={large} />
    </View>
  )
}

/** Water in one row: the icon, the day's total over its goal with a thin bar, then "- Glass" and "+ Glass". */
function WaterLine({ state, date, goal, large }: { state: TodayState; date: string; goal: number; large: boolean }) {
  const theme = useTheme()
  // Today follows the clock, so a glass drunk just past midnight lands on the new day; a past day is that day.
  const { total, nudge } = useWaterDay(state.isToday ? null : date)
  const [burst, setBurst] = useState(0)
  const day = state.isToday ? '' : `, ${new Date(`${date}T12:00:00`).toLocaleDateString([], { weekday: 'long' })}`
  const water = areaColor(theme, 'water')

  const press = (by: number) => {
    const next = nudge(by)
    if (next === null) return
    haptics.selection()
    if (by > 0) {
      setBurst((b) => b + 1)
      playDing()
    }
    AccessibilityInfo.announceForAccessibility(
      `${fmt(Math.abs(by))} ml ${by > 0 ? 'added' : 'removed'}, ${fmt(next)} of ${fmt(goal)} ml${day}`,
    )
  }

  return (
    <View style={[styles.water, large && styles.waterLarge]}>
      <View style={large ? null : styles.waterAmount} accessible accessibilityLabel={`Water: ${fmt(total)} of ${fmt(goal)} millilitres${day}`}>
        <View style={styles.waterHead}>
          <View>
            <Icon name="water" size={18} color={water} weight="semibold" />
            <WaterBurst fire={burst} />
          </View>
          <Text variant="subheadline" tone="secondary" rounded tabular>
            <Text variant="subheadline" weight="600">
              {fmt(total)}
            </Text>
            {` / ${fmt(goal)} ml`}
          </Text>
        </View>
        <Bar progress={goal > 0 ? total / goal : 0} color={water} height={4} />
      </View>
      <View style={styles.glasses}>
        <Button
          title="Glass"
          icon="minus"
          variant="secondary"
          size="small"
          disabled={total <= 0}
          onPress={() => press(-WATER_GLASS_ML)}
          accessibilityLabel={`Remove a glass, ${WATER_GLASS_ML} millilitres${day}`}
        />
        <Button
          title="Glass"
          icon="add"
          variant="secondary"
          size="small"
          onPress={() => press(WATER_GLASS_ML)}
          accessibilityLabel={`Add a glass, ${WATER_GLASS_ML} millilitres${day}`}
        />
      </View>
    </View>
  )
}

const styles = StyleSheet.create({
  card: { minHeight: SUMMARY_MIN_HEIGHT, borderRadius: CARD_RADIUS, borderCurve: 'continuous', padding: 16, gap: 12 },
  spread: { flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between', columnGap: 8 },
  numeral: { flexDirection: 'row', alignItems: 'baseline', columnGap: 6 },
  // Large text: rows may wrap, and the card grows past its minimum.
  wrap: { flexWrap: 'wrap' },
  shrink: { flexShrink: 1 },
  bar: { overflow: 'hidden', marginVertical: 5 },
  // Pinned to the card's bottom: whatever the lines above hold, water never moves.
  water: { marginTop: 'auto', flexDirection: 'row', alignItems: 'center', gap: 12 },
  waterLarge: { flexDirection: 'column', alignItems: 'stretch' },
  waterAmount: { flex: 1 },
  waterHead: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  glasses: { flexDirection: 'row', alignItems: 'center', gap: 8 },
})
