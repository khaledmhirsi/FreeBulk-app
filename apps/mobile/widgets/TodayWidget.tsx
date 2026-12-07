import { Gauge, HStack, Image, Link, Spacer, Text, VStack, ZStack } from '@expo/ui/swift-ui'
import {
  containerBackground,
  font,
  foregroundStyle,
  frame,
  gaugeStyle,
  lineLimit,
  minimumScaleFactor,
  tint,
  widgetURL,
} from '@expo/ui/swift-ui/modifiers'
import { createWidget, type WidgetEnvironment } from 'expo-widgets'
import { PlatformColor } from 'react-native'
import type { TodaySnapshot } from '../src/widgets/snapshot'

/** Identity colours the widget may use, resolved per colour scheme by the app (tokens.ts owns the values). */
export interface WidgetPalette {
  nutrition: string
  protein: string
  uncertain: string
}

export type TodayWidgetProps = TodaySnapshot & {
  palette: { light: WidgetPalette; dark: WidgetPalette }
}

/**
 * "Today" — protein to go first, calories second, as WidgetKit SwiftUI.
 *
 * This function is serialised by the `'widget'` directive and evaluated inside
 * the widget extension, where the Expo UI components and modifiers are globals.
 * It therefore cannot reach anything else in this module: every helper lives
 * inside it, colours arrive in props, and every sentence arrives ready-made
 * from src/widgets/snapshot-core.ts (which is where the wording is tested).
 *
 * Product rules carried into the widget: a reached target is a tick in the
 * identity colour, an over day is a plain caption, and nothing is ever red;
 * scans still analysing show as "+N pending"; colours are identity only, and
 * are dropped where the system drops them (tinted, clear, Lock Screen).
 *
 * Two runtime constraints of the serialisation: no backslashes (a regex like
 * `\d` loses its escapes on the way through a template literal), and props
 * can be absent — the widget gallery and placeholders render with none, and
 * get representative sample numbers in system colours instead.
 */
function TodayWidgetLayout(props: TodayWidgetProps, env: WidgetEnvironment) {
  'widget'
  const family = env.widgetFamily
  const pad = (n: number) => (n < 10 ? `0${n}` : `${n}`)
  const d = env.date
  const today = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`

  const sample = !props || !props.palette
  const sampleProtein = { value: '78', caption: 'g protein to go', line: '78 g protein to go', fraction: 0.51, reached: false }
  const data = sample
    ? {
        date: today,
        hero: 'protein',
        proteinBlock: sampleProtein,
        kcalBlock: { value: '1,240', caption: 'kcal to go', line: '1,240 kcal to go', fraction: 0.48, reached: false },
        proteinNewDay: sampleProtein,
        carbs: { eaten_g: 130, target_g: 260 },
        fat: { eaten_g: 38, target_g: 75 },
        next: '78 g protein to go, about 40 g at each of 2 meals',
        pendingCount: 0,
      }
    : props

  // Tinted and clear Home Screens ('accented') and the Lock Screen and StandBy
  // ('vibrant') keep only opacity or luminance, so a hue there can only cost
  // contrast. Everything is drawn in the primary style and told apart by words.
  const mono = env.widgetRenderingMode === 'accented' || env.widgetRenderingMode === 'vibrant'
  const colors = mono
    ? { nutrition: 'primary', protein: 'primary', uncertain: 'primary' }
    : sample
      ? { nutrition: 'green', protein: 'blue', uncertain: 'indigo' }
      : env.colorScheme === 'dark'
        ? props.palette.dark
        : props.palette.light

  // Past midnight the entry still carries yesterday's snapshot. A new day then
  // starts from the protein target alone, the one number known to carry over.
  const stale = data.date !== today
  const protein = (stale ? data.proteinNewDay : data.proteinBlock) ?? null
  const kcal = (stale ? null : data.kcalBlock) ?? null
  const kcalLine = stale ? 'New day, tap to log' : kcal ? kcal.line : ''
  const caloriesFirst = data.hero === 'calories' && kcal != null
  const background = containerBackground(PlatformColor('systemBackground'), 'widget')
  const home = widgetURL('freebulk://')

  // The Lock Screen is always protein.
  if (family === 'accessoryInline') {
    return (
      <HStack modifiers={[home]}>
        <Image systemName="fork.knife" />
        <Text>{protein ? protein.line : 'Open FreeBulk'}</Text>
      </HStack>
    )
  }

  if (family === 'accessoryCircular') {
    // The system circular-capacity ring, with the number centred over it.
    return (
      <ZStack modifiers={[containerBackground('clear', 'widget'), home]}>
        <Gauge value={protein ? protein.fraction : 0} modifiers={[gaugeStyle('circularCapacity')]}>
          <Text>{' '}</Text>
        </Gauge>
        <VStack spacing={0}>
          <Text modifiers={[font({ size: 15, weight: 'semibold', design: 'rounded' })]}>{protein ? protein.value : '–'}</Text>
          <Text modifiers={[font({ size: 9, weight: 'medium' })]}>
            {protein ? (protein.reached ? 'g eaten' : 'g to go') : ''}
          </Text>
        </VStack>
      </ZStack>
    )
  }

  if (family === 'accessoryRectangular') {
    return (
      <VStack alignment="leading" spacing={2} modifiers={[containerBackground('clear', 'widget'), home]}>
        <Text modifiers={[font({ textStyle: 'headline' }), lineLimit(1), minimumScaleFactor(0.8)]}>
          {protein ? protein.line : 'Open FreeBulk'}
        </Text>
        {protein ? (
          <Gauge value={protein.fraction} modifiers={[gaugeStyle('linearCapacity')]}>
            <Text>{' '}</Text>
          </Gauge>
        ) : null}
        {kcalLine ? <Text modifiers={[font({ textStyle: 'caption' }), lineLimit(1)]}>{kcalLine}</Text> : null}
      </VStack>
    )
  }

  const block = (b: { value: string; caption: string; fraction: number; reached: boolean }, color: string, size: number) => (
    <VStack alignment="leading" spacing={3} modifiers={[frame({ maxWidth: 10000, alignment: 'leading' })]}>
      <Text modifiers={[font({ size, weight: 'bold', design: 'rounded' }), lineLimit(1), minimumScaleFactor(0.7)]}>{b.value}</Text>
      <HStack spacing={3}>
        {b.reached ? <Image systemName="checkmark.circle.fill" size={11} modifiers={[foregroundStyle(color)]} /> : null}
        <Text
          modifiers={[font({ textStyle: 'caption', weight: 'medium' }), foregroundStyle('secondary'), lineLimit(1), minimumScaleFactor(0.8)]}
        >
          {b.caption}
        </Text>
      </HStack>
      <Gauge value={b.fraction} modifiers={[gaugeStyle('linearCapacity'), tint(color)]}>
        <Text>{' '}</Text>
      </Gauge>
    </VStack>
  )
  const pending =
    !stale && data.pendingCount > 0 ? (
      <Text modifiers={[font({ textStyle: 'caption2', weight: 'semibold' }), foregroundStyle(colors.uncertain), lineLimit(1)]}>
        {`+${data.pendingCount} pending`}
      </Text>
    ) : null

  if (family === 'systemMedium' && protein && kcal) {
    const macro = (label: string, m: { eaten_g: number; target_g: number } | null | undefined) =>
      m ? `${label} ${m.eaten_g}/${m.target_g} g` : ''
    return (
      <VStack alignment="leading" spacing={6} modifiers={[background, home]}>
        <HStack spacing={16}>
          {caloriesFirst ? block(kcal, colors.nutrition, 28) : block(protein, colors.protein, 28)}
          {caloriesFirst ? block(protein, colors.protein, 28) : block(kcal, colors.nutrition, 28)}
        </HStack>
        <HStack>
          <Text modifiers={[font({ textStyle: 'caption' }), foregroundStyle('secondary'), lineLimit(1)]}>
            {`${macro('Carbs', data.carbs)} · ${macro('Fat', data.fat)}`}
          </Text>
          <Spacer />
          {pending}
        </HStack>
        {data.next ? (
          // Its own tap target: the rest of the widget opens Home, this opens the fast meals that close the gap.
          <Link destination="freebulk://fast-meals">
            <Text
              modifiers={[font({ textStyle: 'caption', weight: 'semibold' }), foregroundStyle(colors.protein), lineLimit(1), minimumScaleFactor(0.75)]}
            >
              {data.next}
            </Text>
          </Link>
        ) : null}
      </VStack>
    )
  }

  // Small, and medium before there is a goal or on a new day.
  const hero = caloriesFirst ? kcal : protein
  const heroColor = caloriesFirst ? colors.nutrition : colors.protein
  const secondary = caloriesFirst && protein ? protein.line : kcalLine
  return (
    <VStack alignment="leading" spacing={4} modifiers={[frame({ maxWidth: 10000, alignment: 'leading' }), background, home]}>
      <HStack spacing={5}>
        <Image systemName="fork.knife" size={13} modifiers={[foregroundStyle(heroColor)]} />
        {/* A pending scan takes the label's place (the caption below already names the number), so the secondary line stays. */}
        {pending ?? (
          <Text modifiers={[font({ textStyle: 'footnote', weight: 'semibold' }), foregroundStyle(heroColor)]}>
            {caloriesFirst ? 'Calories' : 'Protein'}
          </Text>
        )}
      </HStack>
      <Spacer />
      {hero ? (
        block(hero, heroColor, 34)
      ) : (
        <Text modifiers={[font({ textStyle: 'subheadline', weight: 'semibold' })]}>Set up FreeBulk to see your protein target</Text>
      )}
      {hero ? (
        <Text modifiers={[font({ textStyle: 'caption2' }), foregroundStyle('secondary'), lineLimit(1), minimumScaleFactor(0.8)]}>
          {secondary}
        </Text>
      ) : null}
    </VStack>
  )
}

export const todayWidget = createWidget<TodayWidgetProps>('FreeBulkToday', TodayWidgetLayout)
