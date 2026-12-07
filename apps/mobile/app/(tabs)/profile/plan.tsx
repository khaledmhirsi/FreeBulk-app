import { useCallback, useEffect, useRef, useState } from 'react'
import { AccessibilityInfo, ActivityIndicator, StyleSheet, View } from 'react-native'
import { reconcileFromMacros } from '@nutai/totals'
import { carbsRemainder, referenceWeightKg, safeFloor } from '@nutai/goals'
import { onLogChanged } from '../../../src/data/events'
import {
  birthPartFrom,
  currentGoal,
  db,
  latestWeightKg,
  overrideTargets,
  setAdaptive,
  setting,
  type CurrentGoal,
} from '../../../src/data/repo'
import { named } from '../../../src/diagnostics/errors'
import { targetsEdited, targetsMoved } from '../../../src/features/profile/plan-core'
import { ProteinPresetPicker } from '../../../src/features/training'
import { usePreferences } from '../../../src/hooks/usePreferences'
import { deficitGuard, MINOR_NOTE, REFERENCE_NOTE, type DeficitGuard } from '../../../src/onboarding/plan-core'
import { useDiscardGuard } from '../../../src/ui/useDiscardGuard'
import { useTheme } from '../../../src/theme/ThemeProvider'
import { Form, FormNote, FormSection, FormTextField, FormToggle, FormValue } from '../../../src/ui/Form'
import { SheetActions } from '../../../src/ui/SheetActions'
import { showUndo, UndoBar } from '../../../src/ui/UndoBar'

/**
 * Targets and Rules: the Edit Targets form and the calorie rules (adapt, roll over, burned calories).
 *
 * The form keeps Edit Goals' rules, because a settings screen that breaks them re-introduces the
 * exact bug the engine was built to prevent:
 *
 *   CARBS ARE THE DERIVED VARIABLE. Editing calories, protein or fat re-solves
 *   carbs as the remainder. There is always exactly one dependent value, so the
 *   four numbers can never drift out of agreement.
 *
 *   CHANGING CALORIES TURNS THE ADAPTIVE LOOP OFF. Silently overwriting a calorie
 *   target someone deliberately typed is the fastest way to lose their trust in
 *   every other number in the app. Editing only protein or fat leaves it on.
 *
 *   THE SAFE FLOOR HOLDS HERE TOO. The same floor the plan and the adaptive loop
 *   use; a target under it cannot be saved, and the screen says why.
 *
 *   THE DEFICIT GUARD HOLDS HERE TOO. Someone under 18 or under a BMI of 18.5
 *   gets maintenance from onboarding; this screen must not be the way around it.
 *
 * The goal is re-read on every goal change (the adapt switch here, Start a New Phase, the weekly
 * adapt), so Save always writes against the row in force. The typed fields reset only when the
 * numbers they show moved (targetsMoved).
 */
export default function PlanAndTargets() {
  const theme = useTheme()
  const { prefs, set } = usePreferences()
  const [base, setBase] = useState<CurrentGoal | null>(null)
  const [kcal, setKcal] = useState('')
  const [protein, setProtein] = useState('')
  const [fat, setFat] = useState('')
  const [saving, setSaving] = useState(false)
  const [floor, setFloor] = useState(0)
  const [weightKg, setWeightKg] = useState(0)
  // What protein is set from: the weight, or the weight at BMI 30 for the height when that is lower.
  const [refKg, setRefKg] = useState(0)
  const [guard, setGuard] = useState<DeficitGuard>(false)
  const [error, setError] = useState<string | null>(null)
  // The protein field is uncontrolled; bumping this remounts it with the picked preset.
  const [proteinRev, setProteinRev] = useState(0)
  // Bumped when the saved targets moved: remounts all three fields with the new numbers.
  const [fieldsRev, setFieldsRev] = useState(0)
  const shown = useRef<CurrentGoal | null>(null)
  // Reloads can overlap (a goal change while one is still reading): only the newest may write state.
  const latest = useRef(0)

  const load = useCallback(() => {
    let alive = true
    const mine = ++latest.current
    void (async () => {
      const g = await currentGoal()
      const profile = await (await db()).get<{ sex: string | null; birth_year: number | null; height_cm: number | null }>(
        'SELECT sex, birth_year, height_cm FROM user_profile WHERE id = 1',
      )
      const kg = await latestWeightKg()
      const birthMonth = birthPartFrom(await setting('profile.birthMonth'))
      const birthDay = birthPartFrom(await setting('profile.birthDay'))
      // Every read is done before this check, so nothing below can be overtaken by a newer load.
      if (!alive || mine !== latest.current || !g) return
      setWeightKg(kg)
      setRefKg(referenceWeightKg(kg, profile?.height_cm ?? null))
      setGuard(
        deficitGuard({
          birthYear: profile?.birth_year ?? null,
          birthMonth,
          birthDay,
          nowMs: Date.now(),
          weightKg: kg,
          heightCm: profile?.height_cm ?? null,
        }),
      )
      const sex = profile?.sex === 'male' || profile?.sex === 'female' ? profile.sex : 'unspecified'
      // Rounded down so a target that already sits on the floor (shown as a whole number) still saves.
      setFloor(Math.floor(safeFloor(sex, g.bmr)))
      setBase(g)
      if (targetsMoved(shown.current, g)) {
        shown.current = g
        setKcal(String(Math.round(g.targetKcal)))
        setProtein(String(Math.round(g.protein_g)))
        setFat(String(Math.round(g.fat_g)))
        setFieldsRev((r) => r + 1)
      }
    })()
    return () => {
      alive = false
    }
  }, [])
  useEffect(load, [load])
  // The adapt switch, Start a New Phase (and its Undo) and a weigh-in all write while this page is open.
  useEffect(() => onLogChanged(() => void load()), [load])

  function onAdaptToggle(on: boolean) {
    void setAdaptive(on, Date.now()).catch((e: unknown) => showUndo(named('ADAPT-TOGGLE', 'Couldn’t change adapting. Nothing changed.', e)))
  }

  const n = (s: string) => {
    const v = Number.parseFloat(s)
    return Number.isFinite(v) && v >= 0 ? v : 0
  }

  const kcalV = n(kcal)
  const proteinV = n(protein)
  const fatV = n(fat)
  // The single derived value.
  const carbsV = carbsRemainder(kcalV, proteinV, fatV)
  const exceeds = kcalV > 0 && 4 * proteinV + 9 * fatV > kcalV
  // A stored plan that already overfills its calories must open with Save available: only a change is blocked.
  const edited = targetsEdited(base, { kcal: kcalV, protein: proteinV, fat: fatV })
  const impossible = exceeds && edited
  const belowFloor = kcalV > 0 && kcalV < floor
  // Guarded: calories hold at maintenance. A target already under it can stay; it cannot go lower.
  const guardFloor = base ? Math.min(Math.round(base.tdee), Math.round(base.targetKcal)) : 0
  const deficitBlocked = guard !== false && kcalV > 0 && kcalV < guardFloor
  const blocked = !base || !edited || saving || kcalV <= 0 || impossible || belowFloor || deficitBlocked

  const { leave } = useDiscardGuard(edited && !saving)

  async function save() {
    if (!base || blocked) return
    setSaving(true)
    setError(null)
    try {
      await overrideTargets(
        {
          targetKcal: kcalV,
          macros: { protein_g: proteinV, fat_g: fatV, carbs_g: carbsV, carbsFloored: carbsV === 0 },
        },
        base,
        Date.now(),
      )
      leave()
    } catch (e) {
      // Without this a failed write left Save disabled for good.
      const message = 'Couldn’t save your targets. Nothing was changed. Try again.'
      setError(named('GOALS-SAVE', message, e))
      AccessibilityInfo.announceForAccessibility(message)
      setSaving(false)
    }
  }

  return (
    <>
      {/* A pushed page: Back is the cancel, so only Save goes in the bar. */}
      <SheetActions confirm={{ label: 'Save', onPress: () => void save(), disabled: blocked }} />
      {!base ? (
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
          <FormSection
            title="Daily Targets"
            footer={`${base.adaptive ? 'Changing calories turns weekly adjusting off. ' : ''}Carbs are always the remainder, so your four numbers can never disagree.`}
          >
            <FormTextField key={`kcal-${fieldsRev}`} label="Calories" unit="kcal" keyboard="number" defaultValue={kcal} onChangeText={setKcal} />
            {refKg > 0 ? (
              <ProteinPresetPicker
                variant="menu"
                weightKg={refKg}
                protein_g={proteinV}
                onChange={(g) => {
                  setProtein(String(g))
                  setProteinRev((r) => r + 1)
                }}
              />
            ) : null}
            <FormTextField
              key={`protein-${fieldsRev}-${proteinRev}`}
              label="Protein"
              unit="g"
              keyboard="number"
              defaultValue={protein}
              onChangeText={setProtein}
            />
            <FormTextField key={`fat-${fieldsRev}`} label="Fat" unit="g" keyboard="number" defaultValue={fat} onChangeText={setFat} />
            <FormValue label="Carbs" value={`${Math.round(carbsV)} g`} strong />
          </FormSection>

          {belowFloor ? (
            <FormSection>
              <FormNote>
                {`FreeBulk keeps calorie targets at ${floor.toLocaleString()} kcal or above for you. That is the floor your plan uses: 1.2 times the energy your body uses at rest, and never under 1,200 kcal (1,500 for men). Enter ${floor.toLocaleString()} or more to save.`}
              </FormNote>
            </FormSection>
          ) : null}

          {deficitBlocked ? (
            <FormSection>
              <FormNote>
                {`${
                  guard === 'minor'
                    ? MINOR_NOTE
                    : 'Your weight is below a BMI of 18.5, so FreeBulk holds calories at maintenance instead of setting a deficit. You can find support resources in Profile, under Help and Privacy.'
                } Enter ${guardFloor.toLocaleString()} or more to save.`}
              </FormNote>
            </FormSection>
          ) : null}

          {refKg > 0 && refKg < weightKg ? (
            <FormSection>
              <FormNote>{REFERENCE_NOTE}</FormNote>
            </FormSection>
          ) : null}

          {exceeds ? (
            <FormSection>
              <FormNote>
                {`Protein and fat alone already exceed ${Math.round(kcalV)} kcal (${Math.round(reconcileFromMacros(proteinV, 0, fatV))} kcal). Raise calories or lower one of them.`}
              </FormNote>
            </FormSection>
          ) : null}

          {prefs ? (
            <FormSection
              title="Calorie Target"
              footer="Exercise calorie estimates, from MET tables or a watch, run high. That is why adding them back is off unless you turn it on."
            >
              <FormToggle
                label="Adapt My Calorie Target"
                subtitle={base.adaptive ? 'Follows your weight trend and intake, at most once a week' : 'Off: your target stays as you set it'}
                value={base.adaptive}
                onValueChange={onAdaptToggle}
              />
              <FormToggle
                label="Roll Over Unused Calories"
                subtitle={`Up to ${prefs.rolloverCapKcal} kcal carries into the next day`}
                value={prefs.rollover}
                onValueChange={(v) => void set('rollover', v)}
              />
              <FormToggle
                label="Add Burned Calories to Target"
                subtitle="Workouts and Health active energy raise today's target"
                value={prefs.addBurnedCalories}
                onValueChange={(v) => void set('addBurnedCalories', v)}
              />
            </FormSection>
          ) : null}

        </Form>
      )}
      <UndoBar aboveTabBar />
    </>
  )
}

const styles = StyleSheet.create({
  loading: { flex: 1, alignItems: 'center', justifyContent: 'center' },
})
