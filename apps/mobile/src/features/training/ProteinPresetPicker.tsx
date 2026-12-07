import { PROTEIN_PRESETS, matchingProteinPreset, proteinTargetG } from '@nutai/goals'
import { FormPicker } from '../../ui/Form'

const CUSTOM = 'custom'

/**
 * Protein as a g/kg choice, for use INSIDE a `FormSection` (it renders one
 * `FormPicker`, so it is a real SwiftUI picker on iOS).
 *
 * Shows each preset with the grams it means at this body weight. A typed value
 * that matches no preset shows as "Custom" and is left alone.
 */
export function ProteinPresetPicker({
  weightKg,
  protein_g,
  onChange,
  variant = 'inline',
}: {
  weightKg: number
  /** The protein target currently in the form. */
  protein_g: number
  /** Called with whole grams when a preset is picked. */
  onChange: (protein_g: number, gPerKg: number) => void
  variant?: 'inline' | 'menu'
}) {
  const current = matchingProteinPreset(weightKg, protein_g)
  return (
    <FormPicker
      label="Protein per kg"
      variant={variant}
      value={current == null ? CUSTOM : String(current)}
      options={[
        ...PROTEIN_PRESETS.map((p) => ({
          value: String(p.gPerKg),
          label: `${p.gPerKg.toFixed(1)} g/kg · ${proteinTargetG(weightKg, p.gPerKg)} g a day`,
          subtitle: p.explanation,
        })),
        ...(current == null ? [{ value: CUSTOM, label: `Custom · ${Math.round(protein_g)} g a day` }] : []),
      ]}
      onChange={(v) => {
        const preset = PROTEIN_PRESETS.find((p) => String(p.gPerKg) === v)
        if (preset) onChange(proteinTargetG(weightKg, preset.gPerKg), preset.gPerKg)
      }}
    />
  )
}
