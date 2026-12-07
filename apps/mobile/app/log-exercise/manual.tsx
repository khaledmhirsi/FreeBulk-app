import { useState } from 'react'
import { logExercise } from '../../src/data/repo'
import { Form, FormSection, FormTextField } from '../../src/ui/Form'
import { SheetActions } from '../../src/ui/SheetActions'
import { useCloseModal } from '../../src/ui/useCloseModal'

/** Manual: the user's own number, recorded verbatim. */
export default function ManualScreen() {
  const close = useCloseModal()
  const [kcal, setKcal] = useState('')
  const [name, setName] = useState('')
  const [saving, setSaving] = useState(false)

  const n = Number.parseInt(kcal, 10)
  const valid = Number.isFinite(n) && n > 0 && n <= 5000

  async function add() {
    if (!valid || saving) return
    setSaving(true)
    await logExercise(name.trim() || 'Workout', n)
    close()
  }

  return (
    <>
      <SheetActions confirm={{ label: 'Add', onPress: () => void add(), disabled: !valid || saving }} />
      <Form>
        <FormSection footer="Recorded exactly as entered. Your number, your log.">
          <FormTextField label="Calories Burned" unit="kcal" keyboard="number" placeholder="250" autoFocus onChangeText={setKcal} />
          <FormTextField label="Name" placeholder="Workout" onChangeText={setName} />
        </FormSection>
      </Form>
    </>
  )
}
