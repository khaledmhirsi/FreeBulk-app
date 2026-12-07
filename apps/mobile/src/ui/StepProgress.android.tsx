import { Host, LinearProgressIndicator } from '@expo/ui/jetpack-compose'
import { fillMaxWidth } from '@expo/ui/jetpack-compose/modifiers'
import type { StepProgressProps } from './StepProgress'

export type { StepProgressProps } from './StepProgress'

/** Android: Material 3 linear progress indicator, in `color` or the dynamic primary colour. */
export function StepProgress({ step, total, width = 180, color }: StepProgressProps) {
  const value = total > 0 ? Math.min(1, Math.max(0, step / total)) : 0
  return (
    <Host style={{ width, height: 8 }}>
      <LinearProgressIndicator progress={value} {...(color ? { color } : {})} modifiers={[fillMaxWidth()]} />
    </Host>
  )
}
