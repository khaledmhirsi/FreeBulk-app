import { Stack, useLocalSearchParams } from 'expo-router'
import { useState } from 'react'
import { latestWeightKg, logExercise } from '../../src/data/repo'
import { exerciseKcal, INTENSITY_ANCHORS, type ExerciseKind, type Intensity } from '../../src/exercise/met'
import { workoutName } from '../../src/exercise/workout-name'
import { Form, FormPicker, FormSection, FormTextField } from '../../src/ui/Form'
import { SheetActions } from '../../src/ui/SheetActions'
import { useCloseModal } from '../../src/ui/useCloseModal'

const KIND_META: Record<ExerciseKind, { title: string }> = {
  run: { title: 'Run' },
  weights: { title: 'Weights' },
}

const DURATIONS = ['15', '30', '60', '90'] as const

/** Run / Weights: pick an intensity anchor and a duration. Deterministic. */
export default function IntensityScreen() {
  const params = useLocalSearchParams<{ exercise?: string }>()
  const exercise: ExerciseKind = params.exercise === 'weights' ? 'weights' : 'run'
  const close = useCloseModal()

  const [level, setLevel] = useState<Intensity>('medium')
  const [minutes, setMinutes] = useState('15')
  // Remounts the minutes field when a preset is tapped, so it shows the preset.
  const [fieldKey, setFieldKey] = useState(0)
  const [saving, setSaving] = useState(false)

  const anchors = INTENSITY_ANCHORS[exercise]
  const mins = Number.parseInt(minutes, 10)
  const valid = Number.isFinite(mins) && mins > 0 && mins <= 600
  const preset = (DURATIONS as readonly string[]).includes(minutes) ? (minutes as (typeof DURATIONS)[number]) : null

  async function save() {
    if (!valid || saving) return
    setSaving(true)
    const kg = await latestWeightKg()
    const kcal = exerciseKcal(exercise, level, kg, mins)
    await logExercise(workoutName(KIND_META[exercise].title, level, `${mins} min`), kcal)
    close()
  }

  return (
    <>
      <Stack.Screen options={{ title: KIND_META[exercise].title }} />
      <SheetActions confirm={{ label: 'Add', onPress: () => void save(), disabled: !valid || saving }} />
      <Form>
        <FormSection title="Intensity">
          <FormPicker
            label="Intensity"
            variant="inline"
            value={level}
            onChange={setLevel}
            options={anchors.map((a) => ({ value: a.level, label: a.title, subtitle: a.desc }))}
          />
        </FormSection>
        <FormSection title="Duration" footer="Calories = MET for this intensity × your latest weight × minutes.">
          <FormPicker
            label="Preset"
            variant="segmented"
            // A typed length that is not a preset selects none of them, so the two controls never disagree.
            value={preset ?? ''}
            onChange={(d) => {
              setMinutes(d)
              setFieldKey((k) => k + 1)
            }}
            options={DURATIONS.map((d) => ({ value: d, label: `${d} min` }))}
          />
          <FormTextField key={fieldKey} label="Minutes" unit="min" keyboard="number" defaultValue={minutes} onChangeText={setMinutes} />
        </FormSection>
      </Form>
    </>
  )
}
