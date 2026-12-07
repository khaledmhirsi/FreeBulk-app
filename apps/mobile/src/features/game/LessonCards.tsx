import { router } from 'expo-router'
import { useRef } from 'react'
import { Pressable, ScrollView, StyleSheet, View } from 'react-native'
import { areaSoft } from '../../theme/area'
import { useTheme } from '../../theme/ThemeProvider'
import { layout } from '../../theme/tokens'
import { CARD_RADIUS } from '../../ui/Card'
import { haptics } from '../../ui/haptics'
import { Icon } from '../../ui/Icon'
import { Text } from '../../ui/Text'
import { useLargeText } from '../../ui/useLargeText'
import { useGame } from './game'
import { lessonCard, type LessonPath } from './lessons'

const CARD_WIDTH = 168

/**
 * Progress's Learn row: one card per lesson on the path. Finished ones carry a tick, the next one sits
 * on the protein colour, locked ones are dimmed and do not open. At large text the cards stack.
 */
export function LessonCards() {
  const g = useGame()
  const large = useLargeText()
  const scroll = useRef<ScrollView>(null)
  const steps = g?.lessons.steps
  if (!steps?.length) return null

  const cards = steps.map((step) => (
    <LessonCardView
      key={step.lesson.id}
      step={step}
      large={large}
      // Start the row at the next lesson, not at the first one finished weeks ago.
      {...(step.state === 'next' && !large
        ? { onLayout: (x: number) => scroll.current?.scrollTo({ x: Math.max(0, x - layout.screen), animated: false }) }
        : {})}
    />
  ))

  if (large) return <View style={styles.column}>{cards}</View>
  return (
    <ScrollView
      ref={scroll}
      horizontal
      showsHorizontalScrollIndicator={false}
      style={styles.bleed}
      contentContainerStyle={styles.row}
    >
      {cards}
    </ScrollView>
  )
}

function LessonCardView({
  step,
  large,
  onLayout,
}: {
  step: LessonPath['steps'][number]
  large: boolean
  onLayout?: (x: number) => void
}) {
  const theme = useTheme()
  const { lesson, state } = step
  const { caption, label, opens } = lessonCard(step)
  const next = state === 'next'

  const body = (
    <>
      {next ? (
        <View style={[styles.circle, { backgroundColor: theme.protein }]}>
          <Icon name="sparkles" size={16} color={theme.onTint} weight="semibold" />
        </View>
      ) : (
        <Icon
          name={state === 'done' ? 'check' : state === 'locked' ? 'lock' : 'info'}
          size={20}
          color={state === 'done' ? theme.affirm : theme.textFaint}
          weight="semibold"
          scaleWithText
        />
      )}
      <Text variant="subheadline" weight="600" style={styles.title} {...(large ? {} : { numberOfLines: 3 })}>
        {lesson.title}
      </Text>
      <Text variant="caption1" tone="secondary">
        {caption}
      </Text>
    </>
  )
  const style = [
    styles.card,
    !large && styles.fixed,
    { backgroundColor: next ? areaSoft(theme, 'protein') : theme.bgElevated },
    !opens && styles.locked,
  ]
  const layoutProp = onLayout ? { onLayout: (e: { nativeEvent: { layout: { x: number } } }) => onLayout(e.nativeEvent.layout.x) } : {}

  if (!opens) {
    return (
      <View style={style} accessible accessibilityLabel={label} accessibilityState={{ disabled: true }} {...layoutProp}>
        {body}
      </View>
    )
  }
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      android_ripple={{ color: theme.bgSunken, foreground: true }}
      onPress={() => {
        haptics.lightTap()
        router.push({ pathname: '/learn', params: { lesson: lesson.id } })
      }}
      style={({ pressed }) => [...style, pressed && styles.pressed]}
      {...layoutProp}
    >
      {body}
    </Pressable>
  )
}

const styles = StyleSheet.create({
  // The row runs to the screen edges and scrolls under them, like the Eat Again row.
  bleed: { marginHorizontal: -layout.screen },
  row: { paddingHorizontal: layout.screen, gap: layout.cardGap },
  column: { gap: layout.cardGap },
  card: { padding: 14, gap: 6, borderRadius: CARD_RADIUS, borderCurve: 'continuous', overflow: 'hidden' },
  fixed: { width: CARD_WIDTH, minHeight: 132 },
  title: { flexGrow: 1 },
  circle: { width: 28, height: 28, borderRadius: 14, alignItems: 'center', justifyContent: 'center' },
  locked: { opacity: 0.5 },
  // Opacity only: no movement, so nothing to turn off for Reduce Motion.
  pressed: { opacity: 0.7 },
})
