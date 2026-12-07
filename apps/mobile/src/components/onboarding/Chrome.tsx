import { Stack } from 'expo-router'
import type { ReactNode } from 'react'
import { Platform, ScrollView, StyleSheet, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { useTheme } from '../../theme/ThemeProvider'
import { Button } from '../../ui/Button'
import { StepProgress } from '../../ui/StepProgress'
import { Text } from '../../ui/Text'

/**
 * Shared onboarding chrome.
 *
 * The navigation bar is the system's own (see app/onboarding/_layout.tsx): the
 * back button, the edge swipe and the bar material come from the platform, and
 * the step progress sits in the title slot as a native progress view. Below it,
 * a large title, an optional explanation, the screen's content, and the actions
 * docked above the home indicator — a prominent Continue and an optional plain
 * secondary action.
 *
 * Every screen in the flow uses this, which is what keeps them feeling like one.
 */

const IOS = Platform.OS === 'ios'
const GUTTER = 20

export interface OnboardingScreenProps {
  /** Position in the questions. Omit both for the optional setup after the plan: no progress bar. */
  step?: number
  total?: number
  title: string
  subtitle?: string
  children?: ReactNode
  /** Primary action label. */
  cta?: string
  onCta: () => void
  ctaDisabled?: boolean
  /** Secondary action beneath the primary, e.g. Skip or No. */
  secondaryLabel?: string | undefined
  onSecondary?: () => void
  /** Center the content block vertically. Content always scrolls when it overflows. */
  centerContent?: boolean
}

export function OnboardingScreen({
  step,
  total,
  title,
  subtitle,
  children,
  cta = 'Continue',
  onCta,
  ctaDisabled = false,
  secondaryLabel,
  onSecondary,
  centerContent = false,
}: OnboardingScreenProps) {
  const theme = useTheme()
  const insets = useSafeAreaInsets()

  return (
    <View style={{ flex: 1, backgroundColor: theme.bg }}>
      {step && total ? <Stack.Screen options={{ headerTitle: () => <StepProgress step={step} total={total} color={theme.protein} /> }} /> : null}

      <ScrollView
        contentInsetAdjustmentBehavior="never"
        alwaysBounceVertical={false}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="interactive"
        showsVerticalScrollIndicator={false}
        contentContainerStyle={styles.scroll}
      >
        {title ? (
          <Text variant="largeTitle" accessibilityRole="header">
            {title}
          </Text>
        ) : null}
        {subtitle ? (
          <Text variant="body" tone="secondary" style={{ marginTop: 8 }}>
            {subtitle}
          </Text>
        ) : null}
        <View style={[styles.content, !title && !subtitle && { marginTop: 0 }, centerContent && styles.center]}>
          {children}
        </View>
      </ScrollView>

      <View style={[styles.dock, { paddingBottom: Math.max(insets.bottom, 16) + (IOS ? 0 : 8) }]}>
        <Button
          title={cta}
          onPress={onCta}
          disabled={ctaDisabled}
          // A greyed button alone says nothing to a screen reader: say why it is off.
          {...(ctaDisabled ? { accessibilityLabel: `${cta}. Answer the question above first.` } : {})}
          block
          size="large"
        />
        {secondaryLabel ? (
          <Button title={secondaryLabel} onPress={onSecondary ?? (() => {})} variant="plain" block />
        ) : null}
      </View>
    </View>
  )
}

const styles = StyleSheet.create({
  scroll: { flexGrow: 1, paddingHorizontal: GUTTER, paddingTop: 8, paddingBottom: 24 },
  content: { marginTop: 24 },
  center: { flex: 1, justifyContent: 'center' },
  dock: { paddingHorizontal: GUTTER, paddingTop: 12, gap: 6 },
})
