import { router, Stack, useLocalSearchParams } from 'expo-router'
import { useEffect, useState } from 'react'
import { Alert, StyleSheet, View } from 'react-native'
import { named } from '../src/diagnostics/errors'
import { deleteExercise, restoreExercise } from '../src/data/repo'
import { noonOf } from '../src/features/home'
import {
  discardDraft,
  formatVolume,
  formatWeight,
  sessionLine,
  sessionSummary,
  useWorkoutDraft,
  workoutDetail,
  type WorkoutDetail,
} from '../src/features/workouts'
import { usePreferences } from '../src/hooks/usePreferences'
import { useLocalDate } from '../src/hooks/useToday'
import { useTheme } from '../src/theme/ThemeProvider'
import { BigButton } from '../src/ui/BigButton'
import { Button } from '../src/ui/Button'
import { HighlightCard, Metric } from '../src/ui/Card'
import { LIST_INSET, ListRow, ListSection } from '../src/ui/List'
import { ScrollScreen } from '../src/ui/ScrollScreen'
import { Text } from '../src/ui/Text'
import { showUndo, UndoBar } from '../src/ui/UndoBar'
import { closeModal } from '../src/ui/useCloseModal'

const fmt = (n: number) => Math.round(n).toLocaleString()
const reps = (n: number) => `${n.toLocaleString()} ${n === 1 ? 'rep' : 'reps'}`

/** A saved lifting session, to read: its exercises and sets. Repeat it, or delete it with Undo. */
export default function WorkoutDetailScreen() {
  const theme = useTheme()
  const today = useLocalDate()
  const { prefs } = usePreferences()
  const draft = useWorkoutDraft()
  const entryId = Number(useLocalSearchParams<{ id?: string }>().id)
  // Undefined until read; null when the workout is gone.
  const [detail, setDetail] = useState<WorkoutDetail | null>()

  useEffect(() => {
    let alive = true
    void workoutDetail(entryId).then(
      (d) => {
        if (alive) setDetail(d)
      },
      () => {
        if (alive) setDetail(null)
      },
    )
    return () => {
      alive = false
    }
  }, [entryId])

  if (detail === undefined || !prefs) return <View style={[styles.fill, { backgroundColor: theme.bg }]} />
  if (detail === null) {
    return (
      <View style={[styles.fill, styles.gone, { backgroundColor: theme.bg }]}>
        <Text variant="body" tone="secondary" align="center">
          This workout is no longer in your log.
        </Text>
      </View>
    )
  }

  const units = prefs.units
  const summary = sessionSummary(detail.exercises)
  const volume = formatVolume(summary.volumeKg, units)
  const day =
    detail.date === today ? 'Today' : noonOf(detail.date).toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' })

  const repeat = () => router.push({ pathname: '/workout', params: { repeat: String(detail.id) } } as never)
  const onRepeat = () => {
    // One workout at a time: the one in progress is resumed unless the person says to replace it.
    if (!draft || draft.exercises.length === 0) return repeat()
    Alert.alert('A workout is in progress', `Replace ${draft.name} with this one? Its sets are not saved anywhere else.`, [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Resume Workout', onPress: () => router.push('/workout' as never) },
      {
        text: 'Replace Workout',
        style: 'destructive',
        onPress: () => {
          discardDraft()
          repeat()
        },
      },
    ])
  }

  // Undo instead of a confirmation: the workout comes back with its sets.
  async function onDelete(d: WorkoutDetail) {
    try {
      const removed = await deleteExercise(d.id)
      if (removed) showUndo(`Deleted ${d.name}`, () => restoreExercise(removed))
      closeModal()
    } catch (e) {
      showUndo(named('WORKOUT-DELETE', `Couldn’t delete ${d.name}. Nothing changed.`, e))
    }
  }

  return (
    <>
      <Stack.Screen options={{ title: detail.name }} />
      <ScrollScreen contentContainerStyle={styles.content}>
        <HighlightCard icon="dumbbell" title={detail.name} area="training" meta={day}>
          {detail.durationMin != null ? <Metric value={detail.durationMin.toLocaleString()} unit="min" /> : null}
          <Text variant="body" tabular>
            {sessionLine({ durationMin: null, exercises: summary.exercises, sets: summary.sets })}
          </Text>
          <Text variant="subheadline" tone="secondary" tabular>
            {[...(volume ? [`${volume} lifted`] : []), ...(detail.kcal > 0 ? [`${fmt(detail.kcal)} kcal`] : [])].join(' · ')}
          </Text>
        </HighlightCard>

        {detail.exercises.map((exercise, ei) => (
          <ListSection key={ei} title={exercise.name} inset={false} style={styles.section}>
            {exercise.sets.map((set, si) => {
              const value = `${formatWeight(set.weightKg, units)} · ${reps(set.reps)}`
              const title = `Set ${(si + 1).toLocaleString()}`
              return <ListRow key={si} title={title} value={value} accessibilityLabel={`${title}, ${formatWeight(set.weightKg, units)}, ${reps(set.reps)}`} />
            })}
          </ListSection>
        ))}

        <View style={styles.actions}>
          {summary.sets > 0 ? <BigButton title="Repeat This Workout" area="training" onPress={onRepeat} /> : null}
          <Button title="Delete Workout" variant="destructive" onPress={() => void onDelete(detail)} style={styles.delete} />
        </View>
      </ScrollScreen>
      <UndoBar />
    </>
  )
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  gone: { justifyContent: 'center', padding: 32 },
  content: { paddingHorizontal: LIST_INSET, paddingTop: 8 },
  section: { marginTop: 20 },
  actions: { marginTop: 28, gap: 12 },
  delete: { alignSelf: 'center' },
})
