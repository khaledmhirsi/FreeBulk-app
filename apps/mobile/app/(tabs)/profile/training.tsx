import { useFocusEffect } from 'expo-router'
import { useCallback, useEffect, useRef, useState } from 'react'
import { ActivityIndicator, Pressable, StyleSheet, View } from 'react-native'
import type { TrainingExperience } from '@nutai/goals'
import type { Region } from '../../../src/features/workouts'
import { emitLogChanged } from '../../../src/data/events'
import { db, localDate, putSetting } from '../../../src/data/repo'
import { eatMoreLine, weekdaysText } from '../../../src/features/profile/rows-core'
import { NO_MUSCLE_SETTINGS, REGION_NAMES, saveMuscleSettings, useMuscleSettings } from '../../../src/features/workouts'
import { TRAINING_KEYS, trainingDayCore, type TrainingDay } from '../../../src/features/training'
import { useTheme } from '../../../src/theme/ThemeProvider'
import { Form, FormCustom, FormPicker, FormRow, FormSection, FormToggle, FormValue } from '../../../src/ui/Form'
import { Text } from '../../../src/ui/Text'
import { clearUndo, showUndo, UndoBar } from '../../../src/ui/UndoBar'

/** Monday first, as JS weekday numbers. */
const WEEK: ReadonlyArray<{ day: number; short: string; label: string }> = [
  { day: 1, short: 'Mon', label: 'Monday' },
  { day: 2, short: 'Tue', label: 'Tuesday' },
  { day: 3, short: 'Wed', label: 'Wednesday' },
  { day: 4, short: 'Thu', label: 'Thursday' },
  { day: 5, short: 'Fri', label: 'Friday' },
  { day: 6, short: 'Sat', label: 'Saturday' },
  { day: 0, short: 'Sun', label: 'Sunday' },
]

/** A burst of chip taps is one change: Undo shows this long after the last tap. */
const BURST_MS = 800

const EXPERIENCE: ReadonlyArray<{ value: TrainingExperience; label: string }> = [
  { value: 'beginner', label: 'Beginner' },
  { value: 'intermediate', label: 'Intermediate' },
  { value: 'advanced', label: 'Advanced' },
]

/**
 * Usual training days, the "Eat more on training days" preference, and lifting
 * experience. Each change saves at once; taps on the day chips in a burst share one Undo.
 */
export default function TrainingSettings() {
  const theme = useTheme()
  const muscleSettings = useMuscleSettings()
  const [state, setState] = useState<TrainingDay | null>(null)
  // Latest days, updated at tap time, and the days from before the first tap of the burst.
  const daysRef = useRef<number[]>([])
  const before = useRef<number[] | null>(null)
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)

  const load = useCallback(async () => {
    setState(await trainingDayCore(await db(), localDate(Date.now())))
  }, [])

  useEffect(() => {
    void load()
    return () => clearTimeout(timer.current)
  }, [load])

  useEffect(() => {
    if (state && before.current == null) daysRef.current = [...state.weekdays]
  }, [state])

  useFocusEffect(
    useCallback(() => {
      return () => {
        clearTimeout(timer.current)
        clearUndo()
      }
    }, []),
  )

  const save = async (key: string, value: string) => {
    await putSetting(key, value)
    // The usual days and the preference both move today's target.
    emitLogChanged('preference')
    await load()
  }

  const setDays = (days: number[]) => save(TRAINING_KEYS.weekdays, days.join(','))

  const toggleDay = (day: number) => {
    const from = daysRef.current
    if (before.current == null) {
      before.current = from
      // An older Undo must not overwrite this burst.
      clearUndo()
    }
    const next = from.includes(day) ? from.filter((d) => d !== day) : [...from, day]
    daysRef.current = next
    setState((s) => (s ? { ...s, weekdays: next } : s))
    void setDays(next)
    clearTimeout(timer.current)
    timer.current = setTimeout(() => {
      const old = before.current
      before.current = null
      if (!old) return
      showUndo('Saved', () => {
        daysRef.current = old
        before.current = null
        setState((s) => (s ? { ...s, weekdays: old } : s))
        return setDays(old)
      })
    }, BURST_MS)
  }

  const showMuscle = (r: Region) => {
    const old = muscleSettings.hidden
    void saveMuscleSettings({ ...muscleSettings, hidden: old.filter((x) => x !== r) })
    // Undo restores the exact previous list, order included.
    showUndo(`${REGION_NAMES[r]} shown`, () => saveMuscleSettings({ ...muscleSettings, hidden: old }))
  }

  if (!state) {
    return (
      <View style={[styles.loading, { backgroundColor: theme.bg }]}>
        <ActivityIndicator />
      </View>
    )
  }

  const { weekdays, eatMore } = state
  const canShift = weekdays.length > 0 && weekdays.length < 7

  return (
    <>
      <Form>
        <FormSection title="Training Days" footer="Sets the day type on Home and Workouts.">
          <FormValue label="Training Days" value={weekdaysText(weekdays)} />
          <FormCustom>
            <View style={styles.chips}>
              {WEEK.map(({ day, short, label }) => {
                const on = weekdays.includes(day)
                return (
                  <Pressable
                    key={day}
                    onPress={() => toggleDay(day)}
                    accessibilityRole="switch"
                    accessibilityLabel={label}
                    accessibilityState={{ checked: on }}
                    style={[styles.chip, { backgroundColor: on ? theme.activity : theme.track }]}
                  >
                    <Text variant="footnote" weight="600" color={on ? theme.onAreaInk : theme.text}>
                      {short}
                    </Text>
                  </Pressable>
                )
              })}
            </View>
          </FormCustom>
        </FormSection>

        <FormSection title="Calories">
          <FormToggle
            label="Eat More on Training Days"
            subtitle={eatMoreLine(state)}
            value={eatMore}
            disabled={!canShift}
            onValueChange={(on) => void save(TRAINING_KEYS.eatMore, on ? '1' : '0')}
          />
        </FormSection>

        <FormSection
          title="Lifting Experience"
          footer="Sets the recommended rate of gain on the Progress tab. Aiming for slower gain as you get more advanced is common coaching guidance, not a trial result."
        >
          <FormPicker
            label="Experience"
            options={EXPERIENCE}
            value={state.experience}
            onChange={(v) => void save(TRAINING_KEYS.experience, v)}
          />
        </FormSection>

        {muscleSettings !== NO_MUSCLE_SETTINGS && muscleSettings.hidden.length > 0 ? (
          <FormSection title="Hidden Muscles" footer="Not listed in Rested longest. The map still shows them.">
            {muscleSettings.hidden.map((r) => (
              <FormRow key={r} label={REGION_NAMES[r]} value="Show" onPress={() => showMuscle(r)} chevron={false} />
            ))}
          </FormSection>
        ) : null}
      </Form>
      <UndoBar aboveTabBar />
    </>
  )
}

const styles = StyleSheet.create({
  chips: { flexDirection: 'row', gap: 4 },
  chip: { flex: 1, minHeight: 44, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
  loading: { flex: 1, alignItems: 'center', justifyContent: 'center' },
})
