import { OptionScreen } from '../../src/components/onboarding/OptionScreen'

export default function GoalScreen() {
  return (
    <OptionScreen
      step="goal"
      field="goal"
      title="What are you training for?"
      subtitle="This sets your protein target and whether your calories sit above, below or at what you burn."
      options={[
        { value: 'gain', label: 'Build Muscle', sublabel: 'A small calorie surplus', glyph: 'muscle', area: 'protein' },
        { value: 'lose', label: 'Lose Fat', sublabel: 'A moderate deficit that keeps protein high', glyph: 'flame', area: 'food' },
        { value: 'maintain', label: 'Maintain', sublabel: 'Hold your weight, hit your protein', glyph: 'scaleBalance', area: 'body' },
      ]}
    />
  )
}
