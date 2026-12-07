import { useEffect, useRef, useState } from 'react'
import { AccessibilityInfo, ActivityIndicator, StyleSheet, View } from 'react-native'
import { loadPreferences, localDate, logWeight, weightHistory } from '../src/data/repo'
import { healthIfOn } from '../src/data/today'
import { healthCopy } from '../src/health/store'
import { healthWeightOffer } from '../src/health/sync-core'
import { useTheme } from '../src/theme/ThemeProvider'
import { Form, FormNote, FormRow, FormSection, FormTextField, FormValue } from '../src/ui/Form'
import { SheetActions } from '../src/ui/SheetActions'
import { showUndo } from '../src/ui/UndoBar'
import { closeModal } from '../src/ui/useCloseModal'
import { named } from '../src/diagnostics/errors'

const LB_PER_KG = 2.20462

/**
 * Log today's weight — Apple Health's "Add Data" sheet.
 *
 * A dated numeric point, nothing more. Deliberately NOT a slider you nudge from
 * yesterday's value — anchoring today's entry to yesterday's is how a weight log
 * quietly becomes fiction. The last weigh-in is only the placeholder.
 *
 * This is also what feeds the adaptive-TDEE loop, which needs about five real
 * weigh-ins before it will touch anyone's target.
 */
export default function LogWeight() {
  const theme = useTheme()
  const [lastKg, setLastKg] = useState<number | null>(null)
  const [imperial, setImperial] = useState(true)
  const [ready, setReady] = useState(false)
  const [text, setText] = useState('')
  const [saving, setSaving] = useState(false)
  const savingRef = useRef(false)
  /** Today's Health weigh-in, offered only when the app has none for today. Filling it still needs Add. */
  const [healthKg, setHealthKg] = useState<number | null>(null)
  const [fieldKey, setFieldKey] = useState(0)
  /** Today's weigh-in already in the log: saving replaces it (one per day), so the sheet says so and offers Undo. */
  const [replacing, setReplacing] = useState<{ date: string; kg: number } | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let alive = true
    void (async () => {
      const now = Date.now()
      const today = localDate(now)
      const [history, prefs] = await Promise.all([weightHistory(), loadPreferences()])
      const units = prefs.units
      const health = await healthIfOn(today, now, prefs)
      if (!alive) return
      const last = history[history.length - 1]
      if (last) setLastKg(last.weightKg)
      // weightHistory's day index: days since epoch of the local date.
      if (last && last.day === Math.floor(Date.parse(`${today}T00:00:00Z`) / 86_400_000)) setReplacing({ date: today, kg: last.weightKg })
      const sample = health?.latestWeightKg != null && health.latestWeightAt != null ? { kg: health.latestWeightKg, at: health.latestWeightAt } : null
      setHealthKg(healthWeightOffer(sample, last?.day ?? null, localDate(now)))
      setImperial(units !== 'metric')
      setReady(true)
    })()
    return () => {
      alive = false
    }
  }, [])

  const min = imperial ? 60 : 30
  const max = imperial ? 500 : 227
  const value = Number.parseFloat(text.replace(',', '.'))
  const valid = Number.isFinite(value) && value >= min && value <= max
  const kg = valid ? (imperial ? value / LB_PER_KG : value) : null

  const shown = (v: number) => `${(imperial ? v * LB_PER_KG : v).toFixed(1)} ${imperial ? 'lb' : 'kg'}`

  async function save() {
    // A ref, not state: re-rendering the SwiftUI form between the tap and the dismissal while
    // the weight field is first responder tripped a UIKit assertion (seen once as a crash on Add).
    // Nothing on screen changes until the sheet is gone, or the save has failed.
    if (savingRef.current || kg == null) return
    savingRef.current = true
    const at = Date.now()
    try {
      await logWeight(kg, at)
    } catch (e) {
      const message = 'Couldn’t save your weight. Nothing changed. Try again.'
      savingRef.current = false
      setSaving(false)
      setError(named('WEIGHT-SAVE', message, e))
      AccessibilityInfo.announceForAccessibility(message)
      return
    }
    closeModal()
    // Only when the save landed on the day that weigh-in belongs to (the sheet may have sat open past midnight).
    const prev = replacing && replacing.date === localDate(at) ? replacing : null
    if (prev) showUndo(`Replaced today’s ${shown(prev.kg)}`, () => logWeight(prev.kg, at))
    else AccessibilityInfo.announceForAccessibility(`Logged ${shown(kg)}`)
  }

  const healthText = healthKg == null ? null : (imperial ? healthKg * LB_PER_KG : healthKg).toFixed(1)
  const fill = () => {
    if (healthText == null) return
    setText(healthText)
    // The field owns its text after mount: remount it to show the filled value.
    setFieldKey((k) => k + 1)
  }

  const placeholder = lastKg != null ? (imperial ? lastKg * LB_PER_KG : lastKg).toFixed(1) : imperial ? '180.0' : '80.0'

  return (
    <>
      <SheetActions
        cancel={{ label: 'Cancel', onPress: () => closeModal() }}
        confirm={{ label: 'Add', onPress: () => void save(), disabled: !valid || saving }}
      />
      {!ready ? (
        <View style={[styles.loading, { backgroundColor: theme.bg }]}>
          <ActivityIndicator />
        </View>
      ) : (
        <Form>
          {error ? (
            <FormSection>
              <FormNote>{error}</FormNote>
            </FormSection>
          ) : null}
          <FormSection footer="One number, dated today. Day-to-day changes are mostly water. The trend line on Progress is the thing worth watching, and it is what adjusts your calorie target.">
            <FormValue label="Date" value="Today" />
            {replacing ? <FormNote>{`Replaces today’s ${shown(replacing.kg)}. One weigh-in a day.`}</FormNote> : null}
            {healthText != null ? (
              <FormRow
                label={`From ${healthCopy?.name ?? 'Health'}`}
                subtitle={`${healthText} ${imperial ? 'lb' : 'kg'}, today`}
                value="Use"
                chevron={false}
                onPress={fill}
                accessibilityHint="Fills the weight field. Nothing is saved until you tap Add."
              />
            ) : null}
            <FormTextField
              key={fieldKey}
              defaultValue={text}
              label="Weight"
              unit={imperial ? 'lb' : 'kg'}
              keyboard="decimal"
              placeholder={placeholder}
              autoFocus
              onChangeText={setText}
            />
          </FormSection>
        </Form>
      )}
    </>
  )
}

const styles = StyleSheet.create({
  loading: { flex: 1, alignItems: 'center', justifyContent: 'center' },
})
