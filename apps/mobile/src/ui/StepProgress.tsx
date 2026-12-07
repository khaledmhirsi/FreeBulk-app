import { Host, ProgressView } from '@expo/ui/swift-ui'
import { tint } from '@expo/ui/swift-ui/modifiers'
import { useTheme } from '../theme/ThemeProvider'

export interface StepProgressProps {
  step: number
  total: number
  width?: number
  /** Bar colour (an area colour); the system accent when omitted. */
  color?: string
}

/**
 * Where you are in a multi-step flow. iOS: a SwiftUI linear `ProgressView`
 * (UIProgressView's look, tinted with the system accent), sized for the
 * navigation bar's title slot. VoiceOver reads it as a percentage.
 */
export function StepProgress({ step, total, width = 180, color }: StepProgressProps) {
  const theme = useTheme()
  const value = total > 0 ? Math.min(1, Math.max(0, step / total)) : 0
  return (
    <Host style={{ width, height: 20 }} colorScheme={theme.isDark ? 'dark' : 'light'}>
      <ProgressView value={value} {...(color ? { modifiers: [tint(color)] } : {})} />
    </Host>
  )
}
