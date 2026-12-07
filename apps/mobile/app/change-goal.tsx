import { useEffect, useMemo, useState } from 'react'
import { AccessibilityInfo, ActivityIndicator, StyleSheet, View } from 'react-native'
import { LB_PER_KG, referenceWeightKg, type Goal } from '@nutai/goals'
import {
  currentGoal,
  currentPhase,
  replanContext,
  setting,
  startPhase,
  undoStartPhase,
  weightHistory,
  type CurrentGoal,
} from '../src/data/repo'
import { parseExperience, TRAINING_KEYS } from '../src/features/training/training-core'
import { usePreferences } from '../src/hooks/usePreferences'
import { REFERENCE_NOTE } from '../src/onboarding/plan-core'
import { paceChoices, parseGoalWeight, replan, type ReplanInputs } from '../src/onboarding/replan-core'
import { useTheme } from '../src/theme/ThemeProvider'
import { Form, FormNote, FormPicker, FormSection, FormTextField, FormToggle, FormValue } from '../src/ui/Form'
import { SheetActions } from '../src/ui/SheetActions'
import { showUndo } from '../src/ui/UndoBar'
import { closeModal } from '../src/ui/useCloseModal'
import { named } from '../src/diagnostics/errors'

/**
 * Change Goal: start a new phase (bulk, cut, maintain) without touching the log.
 *
 * Saving appends one goals row from now; every past day keeps reading against
 * the goal that was in force then. Cancel writes nothing. The deficit guard
 * (under 18, under BMI 18.5) holds here exactly as in onboarding.
 */

const GOALS: ReadonlyArray<{ value: Goal; label: string; subtitle: string }> = [
  { value: 'gain', label: 'Build Muscle', subtitle: 'A small surplus to grow while you train' },
  { value: 'lose', label: 'Lose Fat', subtitle: 'A deficit, high protein, keep your lifts' },
  { value: 'maintain', label: 'Maintain', subtitle: 'Eat at your daily burn and hold your weight' },
]
const PACE_NAMES = ['Slower', 'Steady', 'Faster']

type Context = Awaited<ReturnType<typeof replanContext>> & {
  goal: CurrentGoal
  weightKg: number
  /** False when no weigh-in exists (onboarding writes one): the maths falls back to 80 kg, and no g/kg is shown. */
  weighed: boolean
  experience: ReturnType<typeof parseExperience>
  /** The current phase's pace, % of body weight a week; null when no pace was stored. */
  currentPct: number | null
}

export default function ChangeGoal() {
  const theme = useTheme()
  const { prefs } = usePreferences()
  const imperial = prefs?.units === 'imperial'
  const [ctx, setCtx] = useState<Context | null>(null)
  const [goal, setGoal] = useState<Goal>('gain')
  const [pct, setPct] = useState<string>('')
  const [goalWeight, setGoalWeight] = useState('')
  const [keepProtein, setKeepProtein] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let alive = true
    void (async () => {
      const [g, weights, c, exp, phase] = await Promise.all([
        currentGoal(),
        weightHistory(),
        replanContext(),
        setting(TRAINING_KEYS.experience),
        currentPhase(),
      ])
      const kg = weights[weights.length - 1]?.weightKg
      if (!alive || !g) return
      // Same fallback as Edit Goals when nothing was ever weighed.
      const rateLb = phase?.rateLbPerWeek
      const currentPct = rateLb != null ? ((Math.abs(rateLb) / LB_PER_KG) / (kg ?? 80)) * 100 : null
      setCtx({ ...c, goal: g, weightKg: kg ?? 80, weighed: kg != null, experience: parseExperience(exp), currentPct })
      // Open on the goal in force: a phase change is a choice, never one tap away.
      setGoal(g.goalType)
    })()
    return () => {
      alive = false
    }
  }, [])

  const choices = useMemo(
    () => (ctx ? paceChoices(goal, ctx.experience, { goalType: ctx.goal.goalType, pct: ctx.currentPct }) : { options: [], initial: 0 }),
    [ctx, goal],
  )
  // The current pace (or the middle preset) until one is picked, and again whenever the goal changes the list.
  const chosenPct = choices.options.some((p) => String(p.pct) === pct) ? Number(pct) : choices.initial

  const unit = imperial ? 'lb' : 'kg'
  const toShown = (kg: number) => (imperial ? kg * LB_PER_KG : kg)
  const fmt = (v: number) => Number(v.toFixed(2)).toString()

  // Without the goal weight, to tell whether a withheld deficit came from it (then the field must stay to fix it).
  const inputs = useMemo((): ReplanInputs | null => {
    if (!ctx) return null
    return {
      sex: ctx.sex,
      birthYear: ctx.birthYear,
      birthMonth: ctx.birthMonth,
      birthDay: ctx.birthDay,
      heightCm: ctx.heightCm,
      weightKg: ctx.weightKg,
      activity: ctx.activity,
      goal,
      pctPerWeek: chosenPct,
      goalWeightKg: null,
      keepProtein_g: keepProtein ? ctx.goal.protein_g : null,
      learnedTdee: ctx.learnedTdee,
      nowMs: Date.now(),
    }
  }, [ctx, goal, chosenPct, keepProtein])
  const plan = useMemo(
    // A half-typed number ("6" of "60") parses to null, so it never trips the guard.
    () => (inputs ? replan({ ...inputs, goalWeightKg: parseGoalWeight(goalWeight, imperial, inputs.weightKg, goal) }) : null),
    [inputs, goalWeight, imperial, goal],
  )
  const guardFromGoalWeight = !!plan?.deficitWithheld && !!inputs && !replan(inputs).deficitWithheld

  async function start() {
    if (!plan || saving) return
    setSaving(true)
    setError(null)
    try {
      const started = await startPhase(plan, Date.now())
      closeModal()
      const label = GOALS.find((g) => g.value === plan.goal)!.label
      showUndo(`New phase: ${label}, ${Math.round(plan.target).toLocaleString()} kcal`, () => undoStartPhase(started))
    } catch (e) {
      const message = 'Couldn’t start the new phase. Nothing was changed. Try again.'
      setError(named('PHASE-START', message, e))
      AccessibilityInfo.announceForAccessibility(message)
      setSaving(false)
    }
  }

  if (!ctx || !plan) {
    return (
      <>
        <SheetActions cancel={{ label: 'Cancel', onPress: () => closeModal() }} />
        <View style={[styles.loading, { backgroundColor: theme.bg }]}>
          <ActivityIndicator />
        </View>
      </>
    )
  }

  const before = ctx.goal
  const kg = ctx.weightKg
  const perKg = (g: number) => (ctx.weighed ? ` (${(g / referenceWeightKg(kg, ctx.heightCm)).toFixed(1)}/kg)` : '')
  const n = (v: number) => Math.round(v).toLocaleString()
  const offset = Math.round(plan.targetRaw - plan.tdee)
  const why = `${
    plan.tdeeSource === 'learned'
      ? `Starts from the daily burn FreeBulk learned from your logs and weigh-ins (${n(plan.tdee)} kcal)`
      : `Starts from the formula estimate of your daily burn (${n(plan.tdee)} kcal)`
  }, ${offset > 0 ? `plus ${n(offset)} kcal for the pace you picked` : offset < 0 ? `minus ${n(-offset)} kcal for the pace you picked` : 'with no surplus or deficit'}. Your calorie target will adapt to your weight trend and intake.`
  // Nothing to start, and no change to show, until the user changes the goal, pace, goal weight or protein choice.
  const changed = plan.goal !== before.goalType || chosenPct !== choices.initial || goalWeight.trim() !== '' || keepProtein
  const arrow = (from: string, to: string) => (changed ? `${from} to ${to}` : from)
  const presetCount = choices.options.filter((o) => !o.current).length

  return (
    <>
      <SheetActions
        cancel={{ label: 'Cancel', onPress: () => closeModal() }}
        confirm={{ label: 'Save', onPress: () => void start(), disabled: saving || !changed }}
      />
      <Form>
        {error ? (
          <FormSection>
            <FormNote>{error}</FormNote>
          </FormSection>
        ) : null}

        <FormSection title="Goal" footer="Your log and past days stay exactly as they are. The new phase starts today.">
          <FormPicker label="Goal" variant="inline" options={GOALS} value={goal} onChange={setGoal} />
        </FormSection>

        {plan.note ? (
          <FormSection>
            <FormNote tone="uncertain">{plan.note}</FormNote>
          </FormSection>
        ) : null}

        {/* The note is about protein: a kept protein was not set from the reference weight. */}
        {plan.macros.referenceCapped && !keepProtein ? (
          <FormSection>
            <FormNote>{REFERENCE_NOTE}</FormNote>
          </FormSection>
        ) : null}

        {goal !== 'maintain' && !plan.deficitWithheld ? (
          <FormSection
            title="Pace"
            footer={`Ranges from common coaching guidance for ${ctx.experience} lifters, not proven optimums.`}
          >
            <FormPicker
              label="Pace"
              variant="inline"
              value={String(chosenPct)}
              onChange={setPct}
              options={choices.options.map((p) => {
                const shown = `${fmt(toShown((p.pct / 100) * kg))} ${unit} a week`
                if (p.current) return { value: String(p.pct), label: `Current: ${shown}`, subtitle: `${fmt(p.pct)}% of body weight` }
                const i = choices.options.filter((o) => !o.current).indexOf(p)
                return {
                  value: String(p.pct),
                  label: shown,
                  subtitle: `${presetCount === 3 ? PACE_NAMES[i] : i === 0 ? 'Slower' : 'Faster'} · ${fmt(p.pct)}% of body weight`,
                }
              })}
            />
          </FormSection>
        ) : null}

        {goal !== 'maintain' && (!plan.deficitWithheld || guardFromGoalWeight) ? (
          <FormSection title="Goal Weight" footer="Optional. Shown on Progress; it does not change your pace. Clear it to remove it.">
            <FormTextField
              label="Goal Weight"
              unit={unit}
              keyboard="decimal"
              placeholder="Optional"
              defaultValue={goalWeight}
              onChangeText={setGoalWeight}
            />
          </FormSection>
        ) : null}

        <FormSection>
          <FormToggle
            label="Keep My Protein"
            subtitle={`${n(before.protein_g)} g${perKg(before.protein_g)} now. Off uses the default for this goal.`}
            value={keepProtein}
            onValueChange={setKeepProtein}
          />
        </FormSection>

        <FormSection title="Before and After" footer={changed ? why : 'Pick a different goal or pace to start a new phase.'}>
          <FormValue label="Calories" value={`${arrow(n(before.targetKcal), n(plan.target))} kcal`} strong />
          <FormValue
            label="Protein"
            value={arrow(`${n(before.protein_g)} g${perKg(before.protein_g)}`, `${n(plan.macros.protein_g)} g${perKg(plan.macros.protein_g)}`)}
          />
          <FormValue label="Fat" value={`${arrow(n(before.fat_g), n(plan.macros.fat_g))} g`} />
          <FormValue label="Carbs" value={`${arrow(n(before.carbs_g), n(plan.macros.carbs_g))} g`} />
        </FormSection>

        {!ctx.weighed ? (
          <FormSection>
            <FormNote tone="uncertain">No weigh-in yet, so this plan assumes 80 kg. Log your weight for numbers built on you.</FormNote>
          </FormSection>
        ) : null}

        {plan.floorApplied && plan.floorExplanation ? (
          <FormSection>
            <FormNote tone="uncertain">{`${plan.floorExplanation} FreeBulk does not set targets below this.`}</FormNote>
          </FormSection>
        ) : null}
      </Form>
    </>
  )
}

const styles = StyleSheet.create({
  loading: { flex: 1, alignItems: 'center', justifyContent: 'center' },
})
