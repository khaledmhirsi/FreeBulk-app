import { router } from 'expo-router'
import { AccessibilityInfo, StyleSheet, View } from 'react-native'
import { deleteExercise, restoreExercise } from '../../data/repo'
import type { TodayState } from '../../hooks/useToday'
import { useTheme } from '../../theme/ThemeProvider'
import { ActionMenu } from '../../ui/ActionMenu'
import { Button } from '../../ui/Button'
import { HighlightCard, Metric } from '../../ui/Card'
import { haptics } from '../../ui/haptics'
import { Icon, type IconName } from '../../ui/Icon'
import { Text } from '../../ui/Text'
import { showUndo } from '../../ui/UndoBar'
import { useLargeText } from '../../ui/useLargeText'
import { useTrainingDay, type TrainingSource } from '../training'
import { weekdayOf } from '../training/training-core'
import { healthCopy } from '../../health/store'
import { named } from '../../diagnostics/errors'

/** "Apple Health" on iPhone, "Health Connect" on Android. */
const HEALTH_NAME = healthCopy?.name ?? 'Health'

const fmt = (n: number) => Math.round(n).toLocaleString()
const time = (ms: number) => new Date(ms).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })

/** The symbol for a logged workout: a lifting session (one with sets) is always the dumbbell; any other goes by its name. */
export const workoutIcon = (name: string, sets = 0): IconName =>
  sets > 0 || name.startsWith('Weight') ? 'dumbbell' : name.startsWith('Run') ? 'run' : 'flame'

const SOURCE_TEXT: Record<TrainingSource, string | undefined> = {
  workout: 'Workout logged',
  manual: 'Your choice',
  health: `From ${HEALTH_NAME}`,
  pattern: 'Usual day',
  none: undefined,
}

/**
 * Training and activity as one block: the day's type with its one-tap switch,
 * steps and energy burned where there is a real number (Apple Health is connected
 * in Profile), and the day's workouts, each with its delete.
 * A past day shows its day type and what was logged on it; the switch is today's.
 * The ways to log a workout are the Workouts tab's own, under this card; Training Days live in Profile.
 */
export function TrainingActivityCard({ state }: { state: TodayState }) {
  const theme = useTheme()
  const large = useLargeText()
  const { setTraining } = useTrainingDay()
  const { training: day, exercise, isToday } = state

  // `state.health` is null where there is no Health integration, and when sync is off.
  const steps = isToday ? (state.health?.stepsToday ?? null) : null
  const burned = state.budget?.burnedKcal ?? 0
  const shifted = day.eatMore && day.adjustedKcal != null && day.baseKcal != null && day.adjustedKcal !== day.baseKcal
  // Calories follow the usual weekdays (so the weekly total holds); a workout or the switch only relabels the day.
  const offPattern = day.eatMore && day.trainingKcal !== day.restKcal && day.isTraining !== day.weekdays.includes(weekdayOf(day.date))
  const meta = day.source === 'health' && day.healthWorkoutName ? `From ${HEALTH_NAME}: ${day.healthWorkoutName}` : SOURCE_TEXT[day.source]

  const flip = () => {
    const next = !day.isTraining
    haptics.selection()
    void setTraining(next).then(
      () => AccessibilityInfo.announceForAccessibility(next ? 'Today is now a training day.' : 'Today is now a rest day.'),
      () => showUndo('Couldn’t change today’s day type. Nothing changed.'),
    )
  }

  async function removeWorkout(id: number, name: string) {
    try {
      const removed = await deleteExercise(id)
      if (removed) showUndo(`Deleted ${name}`, () => restoreExercise(removed))
    } catch (e) {
      showUndo(named('ACTIVITY-DELETE', `Couldn’t delete ${name}. Nothing changed.`, e))
    }
  }

  return (
    <HighlightCard
      icon={day.isTraining ? 'dumbbell' : 'lotus'}
      title={day.isTraining ? 'Training Day' : 'Rest Day'}
      area="training"
      {...(meta ? { meta } : {})}
      {...(day.source === 'pattern' ? { onMetaPress: () => router.push('/profile/training') } : {})}
    >
      {steps != null || burned > 0 ? (
        <View style={[styles.metrics, large && styles.metricsLarge]}>
          {steps != null ? (
            <View style={styles.metric} accessible accessibilityLabel={`${fmt(steps)} steps`}>
              <Metric value={fmt(steps)} unit="steps" size="small" />
            </View>
          ) : null}
          {burned > 0 ? (
            <View style={styles.metric} accessible accessibilityLabel={`${fmt(burned)} kilocalories burned`}>
              <Metric value={fmt(burned)} unit="kcal burned" size="small" />
            </View>
          ) : null}
        </View>
      ) : null}

      {offPattern ? (
        <Text variant="footnote" tone="secondary">
          {`${day.isTraining ? 'Training' : 'Rest'} day. Calories follow your usual week, so ${isToday ? 'today’s' : 'this day’s'} target stays the same.`}
        </Text>
      ) : shifted ? (
        <Text variant="footnote" tone="secondary">
          {`${fmt(day.adjustedKcal!)} kcal ${isToday ? 'today' : 'on this day'}: your usual ${fmt(day.baseKcal!)}, moved toward training days. The weekly total is the same.`}
        </Text>
      ) : isToday && day.source === 'none' ? (
        <Text variant="footnote" tone="secondary">
          Set your usual training days in Profile, under Training, and this will know without asking.
        </Text>
      ) : null}

      {!isToday && exercise.entries.length === 0 ? (
        <Text variant="footnote" tone="secondary">
          No workouts logged on this day.
        </Text>
      ) : null}

      {exercise.entries.length > 0 ? (
        <View style={[styles.entries, { borderTopColor: theme.border }]}>
          {exercise.entries.map((e) => (
            <View key={e.id} style={styles.entry}>
              <Icon
                name={workoutIcon(e.name, e.sets)}
                size={18}
                color={theme.activity}
                scaleWithText
              />
              <View style={styles.entryText}>
                <Text variant="subheadline">{e.name}</Text>
                <Text variant="footnote" tone="secondary">
                  {`${time(e.loggedAt)} · ${e.provenance === 'manual' ? 'Logged here' : `From ${HEALTH_NAME}`}`}
                </Text>
              </View>
              <Text variant="subheadline" rounded tabular weight="600">
                {`${fmt(e.kcal)} kcal`}
              </Text>
              {e.provenance === 'manual' ? (
                <ActionMenu
                  accessibilityLabel={`Options for ${e.name}`}
                  actions={[{ label: 'Delete Workout', icon: 'trash', destructive: true, onPress: () => void removeWorkout(e.id, e.name) }]}
                />
              ) : null}
            </View>
          ))}
        </View>
      ) : null}

      {isToday && day.source !== 'workout' ? (
        <View style={styles.actions}>
          <Button title={day.isTraining ? 'Rest Day Instead' : 'Training Today'} variant="secondary" size="small" onPress={flip} />
        </View>
      ) : null}
    </HighlightCard>
  )
}

const styles = StyleSheet.create({
  metrics: { flexDirection: 'row', flexWrap: 'wrap', columnGap: 24, rowGap: 4, marginBottom: 6 },
  metricsLarge: { flexDirection: 'column' },
  metric: { flexShrink: 1 },
  entries: { marginTop: 10, paddingTop: 2, borderTopWidth: StyleSheet.hairlineWidth },
  entry: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 8 },
  entryText: { flex: 1 },
  actions: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8, marginTop: 12 },
})
