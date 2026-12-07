import { useWindowDimensions } from 'react-native'

/**
 * True at the accessibility text sizes (iOS "Larger Accessibility Sizes",
 * Android font scale ≥ 1.5). Apple's guidance at these sizes is to stop
 * placing things side by side: rows become stacks, so text can wrap to the
 * full width instead of being squeezed into a column a word wide.
 */
export function useLargeText(): boolean {
  const { fontScale } = useWindowDimensions()
  return fontScale >= 1.5
}
