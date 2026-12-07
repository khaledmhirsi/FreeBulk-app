import { router } from 'expo-router'
import { useMemo } from 'react'
import { useWindowDimensions, View } from 'react-native'
import { OnboardingScreen } from '../../src/components/onboarding/Chrome'
import { EditableValue, RulerPicker, Segmented, Wheel, WheelHighlight } from '../../src/components/onboarding/Controls'
import { nextRoute, stepIndex, totalSteps } from '../../src/onboarding/flow'
import { clampHeightCm } from '../../src/onboarding/plan-core'
import { defaultWeightKg, kgToLb, lbToKg, setAnswer, useAnswers } from '../../src/onboarding/store'

const DEFAULT_CM = 168 // 5 ft 6 in, the reference default
const CM_PER_IN = 2.54
/** Matches the onboarding screen gutter, so the ruler can run edge to edge. */
const GUTTER = 20

function toFtIn(cm: number): { ft: number; inch: number } {
  const totalIn = Math.round(cm / CM_PER_IN)
  return { ft: Math.floor(totalIn / 12), inch: totalIn % 12 }
}

/** Height and weight, under one units switch. Both are stored in cm and kg, so switching converts and never resets. */
export default function BodyScreen() {
  const { width } = useWindowDimensions()
  const a = useAnswers()
  const imperial = a.units === 'imperial'

  const cm = clampHeightCm(a.heightCm ?? DEFAULT_CM)
  const { ft, inch } = toFtIn(cm)
  const kg = a.weightKg ?? defaultWeightKg(a.units)
  const shownWeight = imperial ? kgToLb(kg) : kg
  const min = imperial ? 60 : 30
  const max = imperial ? 500 : 227

  const feet = useMemo(() => Array.from({ length: 6 }, (_, i) => ({ value: i + 3, label: `${i + 3} ft` })), [])
  const inches = useMemo(() => Array.from({ length: 12 }, (_, i) => ({ value: i, label: `${i} in` })), [])
  const cms = useMemo(() => Array.from({ length: 151 }, (_, i) => ({ value: i + 100, label: `${i + 100} cm` })), [])

  return (
    <OnboardingScreen
      step={stepIndex('body', a.goal)}
      total={totalSteps(a.goal)}
      title="Your Body"
      subtitle="Height and weight estimate the calories you burn. Your protein target is set per kilogram of body weight."
      onCta={() => {
        if (a.heightCm == null) setAnswer('heightCm', DEFAULT_CM)
        if (a.weightKg == null) setAnswer('weightKg', defaultWeightKg(a.units))
        router.push(nextRoute('body', a.goal) as never)
      }}
    >
      <Segmented
        options={[
          { value: 'imperial', label: 'ft, lb' },
          { value: 'metric', label: 'cm, kg' },
        ]}
        value={a.units}
        onChange={(u) => setAnswer('units', u)}
      />

      <View style={{ marginTop: 24, alignItems: 'center' }}>
        <WheelHighlight>
          {imperial ? (
            <>
              <Wheel label="Feet" items={feet} value={ft} width={140} onChange={(v) => setAnswer('heightCm', clampHeightCm((v * 12 + inch) * CM_PER_IN))} />
              <Wheel label="Inches" items={inches} value={inch} width={140} onChange={(v) => setAnswer('heightCm', clampHeightCm((ft * 12 + v) * CM_PER_IN))} />
            </>
          ) : (
            <Wheel label="Centimetres" items={cms} value={Math.round(cm)} width={192} onChange={(v) => setAnswer('heightCm', v)} />
          )}
        </WheelHighlight>
      </View>

      <View style={{ alignItems: 'center', marginTop: 28 }}>
        <EditableValue
          label="Current Weight"
          value={shownWeight}
          unit={imperial ? 'lb' : 'kg'}
          min={min}
          max={max}
          onCommit={(v) => setAnswer('weightKg', imperial ? lbToKg(v) : v)}
        />
      </View>

      <View style={{ marginTop: 16, marginHorizontal: -GUTTER }}>
        <RulerPicker
          width={width}
          min={min}
          max={max}
          step={0.1}
          value={Number(shownWeight.toFixed(1))}
          onChange={(v) => setAnswer('weightKg', imperial ? lbToKg(v) : v)}
        />
      </View>
    </OnboardingScreen>
  )
}
