import { useEffect, useRef, useState } from 'react'
import { ActivityIndicator, Alert, StyleSheet, View } from 'react-native'
import type { Sex } from '@nutai/goals'
import { emitLogChanged } from '../../../src/data/events'
import { currentGoal, currentPhase, db, latestWeightKg, replanContext, setting, type CurrentGoal } from '../../../src/data/repo'
import { BirthDatePicker } from '../../../src/components/onboarding/BirthDatePicker'
import { named } from '../../../src/diagnostics/errors'
import {
  bodyChanges,
  bodyReplan,
  bodyReview,
  readBodyCore,
  saveBodyCore,
  undoBodyCore,
  type Body,
} from '../../../src/features/profile/body-core'
import { heightFromFields } from '../../../src/features/profile/rows-core'
import { parseExperience, TRAINING_KEYS } from '../../../src/features/training/training-core'
import { usePreferences } from '../../../src/hooks/usePreferences'
import { useTheme } from '../../../src/theme/ThemeProvider'
import { Form, FormCustom, FormNote, FormPicker, FormSection, FormTextField } from '../../../src/ui/Form'
import { SheetActions } from '../../../src/ui/SheetActions'
import { showUndo, UndoBar } from '../../../src/ui/UndoBar'
import { useDiscardGuard } from '../../../src/ui/useDiscardGuard'

const CM_PER_IN = 2.54
const SEXES = [
  { value: 'male', label: 'Male' },
  { value: 'female', label: 'Female' },
  { value: 'unspecified', label: 'Other' },
] as const

type Ctx = Awaited<ReturnType<typeof replanContext>> & { goal: CurrentGoal; weightKg: number; phaseRateLb: number | null; experience: ReturnType<typeof parseExperience> }

/** Profile > Body: height, sex and birth date. Save shows one Before/After first, then one Undo. */
export default function BodyPage() {
  const theme = useTheme()
  const { prefs } = usePreferences()
  const imperial = prefs?.units === 'imperial'
  const [before, setBefore] = useState<Body | null>(null)
  const [ctx, setCtx] = useState<Ctx | null>(null)
  // null until that field is edited: untouched fields show, and keep, the stored height.
  const [heightA, setHeightA] = useState<string | null>(null)
  const [heightB, setHeightB] = useState<string | null>(null)
  const [sex, setSex] = useState<Sex>('unspecified')
  const [date, setDate] = useState<Date | null>(null)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  // Held from the review opening until Cancel or a failed save: a second tap on Save could write two goal rows.
  const asking = useRef(false)

  useEffect(() => {
    let alive = true
    void (async () => {
      const [body, g, c, kg, exp, phase] = await Promise.all([
        readBodyCore(await db()),
        currentGoal(),
        replanContext(),
        latestWeightKg(),
        setting(TRAINING_KEYS.experience),
        currentPhase(),
      ])
      if (!alive || !g) return
      setBefore(body)
      setSex(body.sex)
      setCtx({ ...c, goal: g, weightKg: kg || 80, phaseRateLb: phase?.rateLbPerWeek ?? null, experience: parseExperience(exp) })
    })()
    return () => {
      alive = false
    }
  }, [])

  const totalIn = before?.heightCm != null ? Math.round(before.heightCm / CM_PER_IN) : null
  const defA = before?.heightCm == null ? '' : imperial ? String(Math.floor((totalIn ?? 0) / 12)) : String(Math.round(before.heightCm))
  const defB = totalIn == null ? '' : String(totalIn % 12)
  const heightEdited = heightA != null || heightB != null
  // Untouched fields keep the stored cm: a whole-inch round trip must never move the height.
  const draftHeight = !before ? null : heightEdited ? heightFromFields(imperial, heightA ?? defA, heightB ?? defB) : before.heightCm
  const draft: Body | null = before && {
    heightCm: draftHeight,
    sex,
    birthYear: date ? date.getFullYear() : before.birthYear,
    birthMonth: date ? date.getMonth() + 1 : before.birthMonth,
    birthDay: date ? date.getDate() : before.birthDay,
  }
  const changes = before && draft ? bodyChanges(before, draft, imperial) : []
  const heightOk = !heightEdited || draftHeight != null
  const dirty = changes.length > 0 || (heightEdited && !heightOk)
  const { leave } = useDiscardGuard(dirty)
  const blocked = !before || !ctx || saving || !heightOk || changes.length === 0

  function save() {
    if (blocked || !before || !ctx || !draft || asking.current) return
    // A sub-0.5 cm drift is not an edit: keep the stored height beside a sex or birth date change.
    const after: Body = changes.some((c) => c.label === 'Height') ? draft : { ...draft, heightCm: before.heightCm }
    const plan = bodyReplan(
      { goal: ctx.goal, phaseRateLb: ctx.phaseRateLb, weightKg: ctx.weightKg, activity: ctx.activity, learnedTdee: ctx.learnedTdee, experience: ctx.experience },
      after,
      Date.now(),
    )
    const review = bodyReview({ changes, goal: ctx.goal, plan })
    const withheld = Boolean(plan.deficitWithheld)
    const commit = async (targets: typeof plan | null, adaptive: boolean) => {
      setSaving(true)
      setError(null)
      try {
        const h = await db()
        const undo = await saveBodyCore(h, after, targets, adaptive, Date.now())
        emitLogChanged('goal')
        showUndo('Body saved', () => undoBodyCore(h, undo).then(() => emitLogChanged('goal')))
        leave()
      } catch (e) {
        setError(named('BODY-SAVE', 'Couldn’t save your body details. Nothing was changed. Try again.', e))
        setSaving(false)
        asking.current = false
      }
    }
    const label = { save: 'Save', keep: 'Keep My Numbers', new: 'Use New Numbers' } as const
    asking.current = true
    Alert.alert(review.title, review.message, [
      {
        text: 'Cancel',
        style: 'cancel',
        onPress: () => {
          asking.current = false
        },
      },
      ...review.options.map((o) => ({
        text: label[o],
        onPress: () => void commit(o === 'keep' ? null : plan, o === 'new' || withheld ? true : ctx.goal.adaptive),
      })),
    ])
  }

  const today = new Date()
  const minDate = new Date(today.getFullYear() - 100, 0, 1)
  const maxDate = new Date(today.getFullYear() - 13, today.getMonth(), today.getDate())
  const pickerDate = date ?? (before?.birthYear != null ? new Date(before.birthYear, (before.birthMonth ?? 1) - 1, before.birthDay ?? 1) : new Date(2000, 0, 1))

  return (
    <>
      <SheetActions confirm={{ label: 'Save', onPress: save, disabled: blocked }} />
      {!before || !prefs ? (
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
          <FormSection footer="Height, sex and age set your energy at rest, so Save shows how your targets change first. Weight is not here: log it with Log Weight in the + menu.">
            {imperial ? (
              <>
                <FormTextField label="Height" unit="ft" keyboard="number" defaultValue={defA} onChangeText={setHeightA} />
                <FormTextField label="Height" unit="in" keyboard="decimal" defaultValue={defB} onChangeText={setHeightB} />
              </>
            ) : (
              <FormTextField label="Height" unit="cm" keyboard="decimal" defaultValue={defA} onChangeText={setHeightA} />
            )}
            <FormPicker label="Sex" variant="menu" options={SEXES} value={sex} onChange={setSex} />
            <FormCustom>
              <BirthDatePicker date={pickerDate} onDateChange={setDate} minDate={minDate} maxDate={maxDate} />
            </FormCustom>
          </FormSection>
        </Form>
      )}
      <UndoBar aboveTabBar />
    </>
  )
}

const styles = StyleSheet.create({
  loading: { flex: 1, alignItems: 'center', justifyContent: 'center' },
})
