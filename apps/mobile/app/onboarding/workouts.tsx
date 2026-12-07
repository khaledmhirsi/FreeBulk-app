import { OptionScreen } from '../../src/components/onboarding/OptionScreen'

export default function WorkoutsScreen() {
  return (
    <OptionScreen
      step="workouts"
      field="workoutsPerWeek"
      title="How many days a week do you train?"
      subtitle="This scales your calories for how much you train."
      options={[
        { value: '0-2', label: '0–2 days', sublabel: 'Now and then', glyph: 'dot1', area: 'training' },
        { value: '3-5', label: '3–5 days', sublabel: 'Most weeks', glyph: 'dot3', area: 'training' },
        { value: '6+', label: '6+ days', sublabel: 'Nearly every day', glyph: 'dot6', area: 'training' },
      ]}
    />
  )
}
