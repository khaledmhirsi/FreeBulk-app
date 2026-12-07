import { router } from 'expo-router'
import { useWindowDimensions, View } from 'react-native'
import { OnboardingScreen } from '../../src/components/onboarding/Chrome'
import { EditableValue, RulerPicker } from '../../src/components/onboarding/Controls'
import { nextRoute, stepIndex, totalSteps } from '../../src/onboarding/flow'
import { GOAL_WEIGHT_THRESHOLD_LB, MINOR_NOTE, planInputs } from '../../src/onboarding/plan-core'
import { defaultWeightKg, kgToLb, lbToKg, setAnswer, useAnswers } from '../../src/onboarding/store'
import { Notice } from '../../src/ui/Notice'
import { Text } from '../../src/ui/Text'

/** Matches the onboarding screen gutter, so the ruler can run edge to edge. */
const GUTTER = 20

/**
 * Goal weight. Optional: it sets the pace and the target line on Progress, and
 * skipping it gives the default pace. The direction was already chosen, so the
 * ruler only runs that way.
 */
export default function DesiredWeightScreen() {
  const { width } = useWindowDimensions()
  const a = useAnswers()

  const gaining = a.goal === 'gain'
  const currentKg = a.weightKg ?? defaultWeightKg(a.units)
  const kg = a.desiredWeightKg ?? currentKg

  const imperial = a.units === 'imperial'
  const shown = imperial ? kgToLb(kg) : kg
  const shownCurrent = imperial ? kgToLb(currentKg) : currentKg
  const min = gaining ? Math.floor(shownCurrent) : imperial ? 60 : 30
  const max = gaining ? (imperial ? 500 : 227) : Math.ceil(shownCurrent)

  const plan = planInputs({ ...a, weightKg: currentKg, desiredWeightKg: kg })
  const deltaLb = Math.abs(kgToLb(kg) - kgToLb(currentKg))
  const fmt = (lb: number) => (imperial ? `${lb.toFixed(1)} lb` : `${lbToKg(lb).toFixed(1)} kg`)

  const next = () => router.push(nextRoute('desired-weight', a.goal) as never)

  return (
    <OnboardingScreen
      step={stepIndex('desired-weight', a.goal)}
      total={totalSteps(a.goal)}
      title="Do you have a goal weight?"
      subtitle="Optional. It sets your pace and the target line on your progress chart."
      onCta={() => {
        setAnswer('desiredWeightKg', kg)
        next()
      }}
      secondaryLabel="Skip"
      onSecondary={() => {
        setAnswer('desiredWeightKg', null)
        next()
      }}
    >
      <View style={{ alignItems: 'center', marginTop: 32 }}>
        <EditableValue
          label="Goal Weight"
          value={shown}
          unit={imperial ? 'lb' : 'kg'}
          min={min}
          max={max}
          onCommit={(v) => setAnswer('desiredWeightKg', imperial ? lbToKg(v) : v)}
        />
      </View>

      <View style={{ marginTop: 16, marginHorizontal: -GUTTER }}>
        <RulerPicker
          width={width}
          min={min}
          max={max}
          step={0.1}
          value={Number(shown.toFixed(1))}
          onChange={(v) => setAnswer('desiredWeightKg', imperial ? lbToKg(v) : v)}
        />
      </View>

      {plan.deficitWithheld ? (
        // Said HERE, while the number is being chosen, not after the plan is on screen.
        <View style={{ marginTop: 20 }}>
          <Notice tone="uncertain" icon="info">
            {plan.deficitWithheld === 'minor'
              ? MINOR_NOTE
              : 'That is below a BMI of 18.5, so FreeBulk won’t set a calorie deficit toward it. Your plan will hold your calories at maintenance instead.'}
          </Notice>
        </View>
      ) : (
        <Text variant="subheadline" tone="secondary" align="center" accessibilityLiveRegion="polite">
          {plan.targetKg == null
            ? `Move at least ${fmt(GOAL_WEIGHT_THRESHOLD_LB)} to set a goal weight, or skip it.`
            : `${fmt(deltaLb)} to ${gaining ? 'gain' : 'lose'}, at about ${fmt(plan.rateLbPerWeek)} a week.`}
        </Text>
      )}
    </OnboardingScreen>
  )
}
