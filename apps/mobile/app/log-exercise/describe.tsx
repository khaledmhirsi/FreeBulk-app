import { useState } from 'react'
import { ExerciseEstimateZ } from '@nutai/core-schema'
import { modelOrCheapest, type ProviderId } from '@nutai/prompt'
import { latestWeightKg, logExercise, setting } from '../../src/data/repo'
import { workoutName } from '../../src/exercise/workout-name'
import { loadCredential } from '../../src/inference/credentials'
import { runExerciseEstimate } from '../../src/inference/pathA/client'
import { errorLine, named } from '../../src/diagnostics/errors'
import { Form, FormNote, FormProgress, FormSection, FormTextField } from '../../src/ui/Form'
import { SheetActions } from '../../src/ui/SheetActions'
import { useCloseModal } from '../../src/ui/useCloseModal'

/** Describe: the one model-estimated exercise path, labelled as such. */
export default function DescribeScreen() {
  const close = useCloseModal()
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function add() {
    const desc = text.trim()
    if (!desc || busy) return
    setBusy(true)
    setError(null)

    const provider = (await setting('provider')) as ProviderId | 'none' | ''
    const credential = provider && provider !== 'none' ? await loadCredential(provider) : null
    if (!credential || !provider || provider === 'none') {
      setBusy(false)
      setError('Describing a workout needs an API key. Add one in Profile, under Photo Scan, or use Run, Weights or Manual instead.')
      return
    }

    const model = modelOrCheapest(provider, await setting('provider_model'))
    const kg = await latestWeightKg()
    const outcome = await runExerciseEstimate(provider, { model, description: desc, weightKg: kg }, credential)
    const parsed = outcome.ok ? ExerciseEstimateZ.safeParse(outcome.raw) : null

    if (!parsed?.success) {
      setBusy(false)
      const err = outcome.error
      setError(
        outcome.ok
          ? named('EXERCISE-REPLY-SHAPE', 'Could not turn that into an estimate. Try adding a duration.')
          : `${err?.message ?? 'The estimate failed.'} (${errorLine(err?.code ?? 'EXERCISE-FAILED', err?.detail)})`,
      )
      return
    }

    const e = parsed.data
    await logExercise(e.duration_min ? workoutName(e.label, `${Math.round(e.duration_min)} min`) : workoutName(e.label), Math.round(e.calories_kcal))
    close()
  }

  return (
    <>
      <SheetActions confirm={{ label: 'Add', onPress: () => void add(), disabled: !text.trim() || busy }} />
      <Form>
        <FormSection
          title="Your Workout"
          footer="Example: Leg strength training for 35 mins, 9/10 intensity."
        >
          <FormTextField
            label="Workout"
            multiline
            autoFocus
            placeholder="Describe workout time, intensity, etc."
            onChangeText={(t) => {
              setText(t)
              setError(null)
            }}
          />
        </FormSection>
        <FormSection>
          <FormNote tone="uncertain">
            Estimated by your AI provider with your API key. It is an estimate, and it is logged as one. Your description and your latest logged weight are sent to the provider.
          </FormNote>
          {busy ? <FormProgress label="Estimating…" /> : null}
          {error ? <FormNote>{error}</FormNote> : null}
        </FormSection>
      </Form>
    </>
  )
}
