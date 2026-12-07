import type { AndroidSymbol } from 'expo-symbols'
import { SymbolView, type SymbolWeight } from 'expo-symbols'
import { PixelRatio, View, type ColorValue, type StyleProp, type ViewStyle } from 'react-native'
import type { SFSymbol } from 'sf-symbols-typescript'
import { useTheme } from '../theme/ThemeProvider'
import { GLYPH_NAMES, Glyph, type GlyphName } from './Glyph'

/**
 * Semantic icon names → SF Symbols on iOS, Material Symbols on Android.
 *
 * Screens never name a platform symbol directly, so one screen file reads as
 * native on both platforms. Brand glyphs with no system equivalent (macros,
 * micronutrients) fall through to `Glyph`.
 */
const SYMBOLS = {
  add: { ios: 'plus', android: 'add' },
  addCircle: { ios: 'plus.circle.fill', android: 'add_circle' },
  arrowDown: { ios: 'arrow.down', android: 'arrow_downward' },
  arrowUp: { ios: 'arrow.up', android: 'arrow_upward' },
  back: { ios: 'chevron.left', android: 'arrow_back' },
  balance: { ios: 'scalemass', android: 'balance' },
  barcode: { ios: 'barcode.viewfinder', android: 'barcode_scanner' },
  bars: { ios: 'chart.bar.fill', android: 'bar_chart' },
  bed: { ios: 'bed.double.fill', android: 'bed' },
  bolt: { ios: 'bolt.fill', android: 'bolt' },
  boltSlash: { ios: 'bolt.slash.fill', android: 'flash_off' },
  bookmark: { ios: 'bookmark.fill', android: 'bookmark' },
  pin: { ios: 'pin.fill', android: 'push_pin' },
  burger: { ios: 'takeoutbag.and.cup.and.straw.fill', android: 'lunch_dining' },
  calendar: { ios: 'calendar', android: 'calendar_month' },
  camera: { ios: 'camera.fill', android: 'photo_camera' },
  chart: { ios: 'chart.line.uptrend.xyaxis', android: 'show_chart' },
  check: { ios: 'checkmark', android: 'check' },
  checkCircle: { ios: 'checkmark.circle.fill', android: 'check_circle' },
  chevron: { ios: 'chevron.right', android: 'chevron_right' },
  clock: { ios: 'clock.fill', android: 'schedule' },
  close: { ios: 'xmark', android: 'close' },
  copy: { ios: 'doc.on.doc', android: 'content_copy' },
  cpu: { ios: 'cpu', android: 'memory' },
  dumbbell: { ios: 'dumbbell.fill', android: 'fitness_center' },
  ellipsis: { ios: 'ellipsis.circle', android: 'more_horiz' },
  export: { ios: 'square.and.arrow.up', android: 'ios_share' },
  flame: { ios: 'flame.fill', android: 'local_fire_department' },
  food: { ios: 'fork.knife', android: 'restaurant' },
  gauge: { ios: 'speedometer', android: 'speed' },
  grid: { ios: 'square.grid.2x2.fill', android: 'dashboard' },
  handshake: { ios: 'person.2.fill', android: 'handshake' },
  health: { ios: 'heart.text.square.fill', android: 'monitor_heart' },
  heart: { ios: 'heart.fill', android: 'favorite' },
  help: { ios: 'questionmark.circle', android: 'help' },
  import: { ios: 'square.and.arrow.down', android: 'download' },
  info: { ios: 'info.circle', android: 'info' },
  key: { ios: 'key.fill', android: 'key' },
  leaf: { ios: 'leaf.fill', android: 'eco' },
  link: { ios: 'arrow.up.right.square', android: 'open_in_new' },
  list: { ios: 'list.bullet', android: 'list' },
  lock: { ios: 'lock.fill', android: 'lock' },
  lotus: { ios: 'figure.mind.and.body', android: 'self_improvement' },
  minus: { ios: 'minus', android: 'remove' },
  moon: { ios: 'moon.fill', android: 'bedtime' },
  muscle: { ios: 'figure.strengthtraining.traditional', android: 'exercise' },
  nutrition: { ios: 'carrot.fill', android: 'nutrition' },
  nutritionLabel: { ios: 'doc.text.viewfinder', android: 'document_scanner' },
  pencil: { ios: 'pencil', android: 'edit' },
  person: { ios: 'person.crop.circle.fill', android: 'account_circle' },
  photo: { ios: 'photo.on.rectangle', android: 'photo_library' },
  play: { ios: 'play.fill', android: 'play_arrow' },
  receipt: { ios: 'doc.text', android: 'receipt_long' },
  reset: { ios: 'arrow.counterclockwise', android: 'restart_alt' },
  run: { ios: 'figure.run', android: 'directions_run' },
  scale: { ios: 'scalemass.fill', android: 'monitor_weight' },
  scan: { ios: 'camera.viewfinder', android: 'photo_camera' },
  search: { ios: 'magnifyingglass', android: 'search' },
  sparkles: { ios: 'sparkles', android: 'auto_awesome' },
  sprout: { ios: 'leaf.fill', android: 'spa' },
  steps: { ios: 'figure.walk', android: 'directions_walk' },
  sun: { ios: 'sun.max.fill', android: 'wb_sunny' },
  sunrise: { ios: 'sunrise.fill', android: 'wb_twilight' },
  sync: { ios: 'arrow.triangle.2.circlepath', android: 'sync' },
  target: { ios: 'target', android: 'track_changes' },
  thumbDown: { ios: 'hand.thumbsdown.fill', android: 'thumb_down' },
  thumbUp: { ios: 'hand.thumbsup.fill', android: 'thumb_up' },
  trash: { ios: 'trash', android: 'delete' },
  fish: { ios: 'fish.fill', android: 'set_meal' },
  water: { ios: 'drop.fill', android: 'water_drop' },
  bowl: { ios: 'basket.fill', android: 'shopping_basket' },
  science: { ios: 'testtube.2', android: 'science' },
  verified: { ios: 'checkmark.seal.fill', android: 'verified' },
  home: { ios: 'house.fill', android: 'home' },
  // Names the original hand-drawn set used, kept so every call site resolves.
  plus: { ios: 'plus', android: 'add' },
  apple: { ios: 'carrot.fill', android: 'nutrition' },
  meat: { ios: 'frying.pan.fill', android: 'skillet' },
  scaleBalance: { ios: 'scalemass', android: 'balance' },
} as const satisfies Record<string, { ios: SFSymbol; android: AndroidSymbol }>

export type SymbolName = keyof typeof SYMBOLS
/**
 * The symbols a native control (a Button, the add menu) can carry. On Android these are drawn by
 * Jetpack Compose from a vector of their own (ComposeIcon.android.tsx), so each one needs that file.
 */
export type ControlIconName = Extract<
  SymbolName,
  'add' | 'plus' | 'minus' | 'check' | 'close' | 'ellipsis' | 'export' | 'search' | 'camera' | 'link' | 'water' | 'bolt' | 'food' | 'pencil' | 'run' | 'scale' | 'bed'
>
export type IconName = SymbolName | GlyphName

/** The platform symbol pair for a semantic name — for native menus and toolbars. */
export function symbolFor(name: SymbolName): { ios: SFSymbol; android: AndroidSymbol } {
  return SYMBOLS[name]
}

export interface IconProps {
  name: IconName
  size?: number
  color?: ColorValue
  /** A symbol weight, or a stroke width from the original SVG set (mapped). */
  weight?: SymbolWeight | number
  /** Grow with the user's text size (capped), for icons that sit beside text. */
  scaleWithText?: boolean
  style?: StyleProp<ViewStyle>
}

function symbolWeight(w: SymbolWeight | number): SymbolWeight {
  if (typeof w !== 'number') return w
  if (w >= 2.3) return 'bold'
  if (w >= 2) return 'semibold'
  if (w < 1.6) return 'light'
  return 'regular'
}

export function Icon({ name, size = 22, color, weight = 'regular', scaleWithText = false, style }: IconProps) {
  const theme = useTheme()
  const tint = color ?? theme.text
  const px = scaleWithText ? Math.round(size * Math.min(PixelRatio.getFontScale(), 1.6)) : size

  if (GLYPH_NAMES.has(name)) {
    return (
      <View style={[{ width: px, height: px }, style]} accessible={false} importantForAccessibility="no">
        <Glyph name={name as GlyphName} size={px} color={tint} />
      </View>
    )
  }

  const symbol = SYMBOLS[name as SymbolName]
  return (
    <SymbolView
      name={symbol}
      size={px}
      tintColor={tint}
      // A string weight applies on iOS; Android renders Material Symbols Regular.
      weight={symbolWeight(weight)}
      type="monochrome"
      resizeMode="scaleAspectFit"
      accessible={false}
      importantForAccessibility="no"
      style={[{ width: px, height: px }, style]}
    />
  )
}
