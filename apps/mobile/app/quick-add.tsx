import { useRef, useState } from 'react'
import { AccessibilityInfo, StyleSheet, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { quickAddNote, quickAddProblem } from '../src/data/meals-core'
import { loggedMessage } from '../src/data/log-day'
import { deleteMeal, quickAdd } from '../src/data/repo'
import { useTheme } from '../src/theme/ThemeProvider'
import { BigButton } from '../src/ui/BigButton'
import { Form, FormNote, FormSection, FormTextField } from '../src/ui/Form'
import { LIST_INSET } from '../src/ui/List'
import { SheetActions } from '../src/ui/SheetActions'
import { showUndo } from '../src/ui/UndoBar'
import { closeModal } from '../src/ui/useCloseModal'
import { useKeyboardOverlap } from '../src/ui/useKeyboardOverlap'
import { named } from '../src/diagnostics/errors'

/** Blank stays blank (not reported); anything typed must be a number. */
function parse(text: string): number | null {
  const t = text.trim().replace(',', '.')
  return t === '' ? null : Number(t)
}

/**
 * Quick Add: type the calories (macros and a name if you have them) and log.
 *
 * For the label you already read or the number you already know. It is logged
 * as your own estimate, never dressed up as a database food. From Home this is
 * four actions: +, Quick Add, type, Add.
 */
export default function QuickAdd() {
  const theme = useTheme()
  const insets = useSafeAreaInsets()
  // Log rides on top of the keyboard, which is up from the first frame.
  const floor = useRef<View>(null)
  const overlap = useKeyboardOverlap(floor)
  const [name, setName] = useState('')
  const [kcal, setKcal] = useState('')
  const [protein, setProtein] = useState('')
  const [carbs, setCarbs] = useState('')
  const [fat, setFat] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const input = {
    name,
    kcal: parse(kcal) ?? Number.NaN,
    protein_g: parse(protein),
    carbs_g: parse(carbs),
    fat_g: parse(fat),
  }
  const problem = quickAddProblem(input)

  async function save() {
    if (saving || problem) return
    setSaving(true)
    setError(null)
    try {
      const mealId = await quickAdd(input)
      showUndo(loggedMessage(`${Math.round(input.kcal).toLocaleString()} kcal`), async () => {
        await deleteMeal(mealId)
      })
      closeModal()
    } catch (e) {
      const message = 'Couldn’t save this. Nothing was logged. Try again.'
      setError(named('QUICKADD-SAVE', message, e))
      AccessibilityInfo.announceForAccessibility(message)
      setSaving(false)
    }
  }

  return (
    <>
      {/* The header Log stays: it is reachable even when no keyboard event places the dock. */}
      <SheetActions
        cancel={{ label: 'Cancel', onPress: () => closeModal() }}
        confirm={{ label: 'Log', onPress: () => void save(), disabled: !!problem || saving }}
      />
      <View style={styles.screen}>
        <Form>
          {error ? (
            <FormSection>
              <FormNote>{error}</FormNote>
            </FormSection>
          ) : null}
          <FormSection
            footer={quickAddNote([kcal, protein, carbs, fat], problem) ?? 'Logged now as your own estimate. Leave a macro blank if you don’t know it.'}
          >
            <FormTextField label="Protein" unit="g" keyboard="decimal" placeholder="0" autoFocus onChangeText={setProtein} />
            <FormTextField label="Calories" unit="kcal" keyboard="number" placeholder="0" onChangeText={setKcal} />
          </FormSection>
          <FormSection title="Optional">
            <FormTextField label="Carbs" unit="g" keyboard="decimal" placeholder="0" onChangeText={setCarbs} />
            <FormTextField label="Fat" unit="g" keyboard="decimal" placeholder="0" onChangeText={setFat} />
            <FormTextField label="Name" placeholder="Quick Add" onChangeText={setName} />
          </FormSection>
        </Form>
        {/* In the flow under the form, not over it: the form shrinks, so no field hides behind the button. */}
        <View style={[styles.dock, { backgroundColor: theme.bg, marginBottom: overlap, paddingBottom: overlap > 0 ? 12 : Math.max(insets.bottom, 12) }]}>
          <BigButton title={saving ? 'Logging…' : 'Log'} area="food" onPress={() => void save()} disabled={!!problem || saving} />
        </View>
        <View ref={floor} collapsable={false} pointerEvents="none" style={styles.floor} />
      </View>
    </>
  )
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  dock: { paddingHorizontal: LIST_INSET, paddingTop: 12 },
  floor: { position: 'absolute', left: 0, bottom: 0, width: 1, height: 1 },
})
