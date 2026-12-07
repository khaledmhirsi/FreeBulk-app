import { router, useLocalSearchParams } from 'expo-router'
import { useRef, useState } from 'react'
import { AccessibilityInfo, StyleSheet, TextInput, View } from 'react-native'
import { saveLoggedMealAsTemplate, saveMealTemplate } from '../src/data/repo'
import { ingredientsAsEaten, UnmatchedRowsError } from '../src/data/saved-meals-core'
import { needsAmount, needsPick } from '../src/scan/describe-core'
import { useScan } from '../src/scan/store'
import { useTheme } from '../src/theme/ThemeProvider'
import { Notice } from '../src/ui/Notice'
import { markTemplateSaved } from '../src/ui/resultFlags'
import { ScrollScreen } from '../src/ui/ScrollScreen'
import { SheetActions } from '../src/ui/SheetActions'
import { typeScale } from '../src/ui/typography'
import { named } from '../src/diagnostics/errors'

/**
 * Save a meal as a template: the scan being reviewed, or (with `mealId`) a meal
 * already in the log. Saves the CORRECTED ingredient rows, so relogging it
 * later costs nothing — no scan, no network request.
 */
export default function SaveMeal() {
  const theme = useTheme()
  const phase = useScan()
  const params = useLocalSearchParams<{ name?: string; mealId?: string }>()
  const [name, setName] = useState(params.name ?? 'Saved Meal')
  const [error, setError] = useState<string | null>(null)
  const clean = name.trim()
  const loggedMealId = params.mealId ? Number(params.mealId) : null
  // An item with no food or no amount behind it has no numbers to save. The core refuses it too.
  const unmatched =
    loggedMealId == null && phase.kind === 'ready'
      ? phase.result.meal.ingredients.filter((r) => needsPick(r) || needsAmount(r)).map((r) => r.displayName)
      : []
  const canSave = !!clean && unmatched.length === 0 && (loggedMealId != null || phase.kind === 'ready')

  // A ref, not state: Done on the keyboard and the header button can land in the same frame.
  const saving = useRef(false)
  const [busy, setBusy] = useState(false)

  function save() {
    if (!canSave || saving.current) return
    saving.current = true
    setBusy(true)
    setError(null)
    void (async () => {
      try {
        if (loggedMealId != null) {
          await saveLoggedMealAsTemplate(loggedMealId, clean)
        } else if (phase.kind === 'ready') {
          await saveMealTemplate(clean, ingredientsAsEaten(phase.result.meal.ingredients, phase.result.meal.portionEatenFraction))
          markTemplateSaved(phase.photoUri || phase.result.meal.id)
        }
        router.back()
      } catch (e) {
        const message =
          e instanceof UnmatchedRowsError
            ? `Nothing was saved. ${notMatched(e.names)}`
            : 'Couldn’t save this meal. Nothing was saved. Try again.'
        saving.current = false
        setBusy(false)
        setError(named('SAVEMEAL-SAVE', message, e))
        AccessibilityInfo.announceForAccessibility(message)
      }
    })()
  }

  return (
    <>
      <SheetActions
        cancel={{ label: 'Cancel', onPress: () => router.back() }}
        confirm={{ label: 'Save Meal', onPress: save, disabled: !canSave || busy }}
      />
      <ScrollScreen contentContainerStyle={styles.content}>
        <View style={[styles.field, { backgroundColor: theme.bgElevated }]}>
          <TextInput
            autoFocus
            selectTextOnFocus
            value={name}
            onChangeText={setName}
            placeholder="Meal name (e.g. My Breakfast Oatmeal)"
            placeholderTextColor={theme.textFaint}
            returnKeyType="done"
            onSubmitEditing={save}
            accessibilityLabel="Meal name"
            style={[typeScale.body, styles.input, { color: theme.text }]}
          />
        </View>
        {error ? (
          <Notice tone="neutral" style={{ marginTop: 16 }}>
            {error}
          </Notice>
        ) : unmatched.length > 0 ? (
          <Notice tone="uncertain" title="Can’t Save Yet" style={{ marginTop: 16 }}>
            {notMatched(unmatched)}
          </Notice>
        ) : null}
        <Notice tone="neutral" icon="bookmark" style={{ marginTop: 16 }}>
          Saved meals can be relogged in one tap from My Meals: no scan, no network request, and your corrected
          portions kept exactly.
        </Notice>
      </ScrollScreen>
    </>
  )
}

function notMatched(names: string[]): string {
  const one = names.length === 1
  return `${names.join(', ')} ${one ? 'is' : 'are'} not ready: ${one ? 'it needs' : 'each needs'} a food and an amount above 0 g. Set ${one ? 'it' : 'them'} on the review screen or remove ${one ? 'it' : 'them'}, then save.`
}

const styles = StyleSheet.create({
  content: { paddingHorizontal: 16, paddingTop: 12 },
  field: { borderRadius: 16, paddingHorizontal: 14 },
  input: { minHeight: 52 },
})
