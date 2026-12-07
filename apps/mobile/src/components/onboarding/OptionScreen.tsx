import { router } from 'expo-router'
import { Platform, Pressable, StyleSheet, View } from 'react-native'
import { nextRoute, stepIndex, totalSteps, type Step } from '../../onboarding/flow'
import { setAnswer, useAnswers, type OnboardingAnswers } from '../../onboarding/store'
import { areaColor, type Area } from '../../theme/area'
import { useTheme } from '../../theme/ThemeProvider'
import { layout, MIN_TAP_TARGET, space } from '../../theme/tokens'
import { CARD_RADIUS } from '../../ui/Card'
import { haptics } from '../../ui/haptics'
import { Icon, type IconName } from '../../ui/Icon'
import { Text } from '../../ui/Text'
import { useLargeText } from '../../ui/useLargeText'
import { OnboardingScreen } from './Chrome'

/**
 * Every single-choice screen in the flow.
 *
 * Several onboarding screens are the same object: a question, a list of
 * choices, one selection, one Continue. Writing them separately would
 * guarantee they drift apart — a padding here, a disabled rule there — which is
 * exactly the inconsistency that makes a flow feel cheap.
 */
export interface Option<V extends string> {
  value: V
  label: string
  sublabel?: string
  glyph: IconName
  /** The area whose colour fills the icon circle and the selected border. Identity only. */
  area: Area
}

const IOS = Platform.OS === 'ios'
const CIRCLE = 44

export function OptionScreen<K extends keyof OnboardingAnswers>({
  step,
  field,
  title,
  subtitle,
  options,
}: {
  step: Step
  field: K
  title: string
  subtitle?: string
  options: ReadonlyArray<Option<Extract<OnboardingAnswers[K], string>>>
}) {
  const answers = useAnswers()
  const current = answers[field] as Extract<OnboardingAnswers[K], string> | undefined

  return (
    <OnboardingScreen
      step={stepIndex(step, answers.goal)}
      total={totalSteps(answers.goal)}
      title={title}
      {...(subtitle ? { subtitle } : {})}
      // Continue stays disabled until a choice is made: a dimmed button is a
      // clearer instruction than an enabled one that does nothing.
      ctaDisabled={current == null}
      onCta={() => router.push(nextRoute(step, answers.goal) as never)}
    >
      <View style={styles.list} accessibilityRole="radiogroup">
        {options.map((o) => (
          <OptionCard
            key={o.value}
            option={o}
            selected={current === o.value}
            onPress={() => {
              haptics.selection()
              setAnswer(field, o.value as OnboardingAnswers[K])
            }}
          />
        ))}
      </View>
    </OnboardingScreen>
  )
}

/** A full-width card: the area circle, the label, and on the chosen one an area border plus a check. */
function OptionCard({ option, selected, onPress }: { option: Option<string>; selected: boolean; onPress: () => void }) {
  const theme = useTheme()
  const large = useLargeText()
  const color = areaColor(theme, option.area)
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="radio"
      accessibilityState={{ selected, checked: selected }}
      accessibilityLabel={option.sublabel ? `${option.label}, ${option.sublabel}` : option.label}
      android_ripple={{ color: theme.border as string, foreground: true }}
      style={({ pressed }) => [
        styles.card,
        large && styles.cardLarge,
        // The border is always 2 pt so choosing a card does not shift the layout.
        { backgroundColor: theme.bgElevated, borderColor: selected ? color : 'transparent' },
        IOS && pressed ? styles.pressed : null,
      ]}
    >
      <View style={[styles.circle, { backgroundColor: color }]}>
        <Icon name={option.glyph} size={22} color={theme.onTint} weight="semibold" />
      </View>
      <View style={large ? null : styles.text}>
        <Text variant="headline">{option.label}</Text>
        {option.sublabel ? (
          <Text variant="subheadline" tone="secondary">
            {option.sublabel}
          </Text>
        ) : null}
      </View>
      {/* Colour is not the only signal: the chosen card also carries a check. */}
      <View style={[styles.check, large && styles.checkLarge]}>
        {selected ? <Icon name="checkCircle" size={26} color={color} /> : null}
      </View>
    </Pressable>
  )
}

const styles = StyleSheet.create({
  list: { gap: layout.cardGap },
  card: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    minHeight: Math.max(MIN_TAP_TARGET, 72),
    padding: space.lg,
    borderWidth: 2,
    borderRadius: CARD_RADIUS,
    borderCurve: 'continuous',
    overflow: 'hidden',
  },
  // Accessibility sizes: stack, so the label wraps across the full width.
  cardLarge: { flexDirection: 'column', alignItems: 'flex-start' },
  circle: { width: CIRCLE, height: CIRCLE, borderRadius: CIRCLE / 2, alignItems: 'center', justifyContent: 'center' },
  text: { flex: 1, gap: 2 },
  check: { width: 26, height: 26 },
  checkLarge: { position: 'absolute', top: space.lg, right: space.lg },
  pressed: { opacity: 0.7 },
})
