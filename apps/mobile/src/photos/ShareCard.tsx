import { forwardRef, useRef } from 'react'
// React Native's Image, not expo-image: view-shot draws on a software canvas on Android, which cannot draw Glide's hardware bitmaps.
import { Image, PixelRatio, StyleSheet, Text, View, type TextStyle } from 'react-native'
import { brandDark } from '../theme/tokens'
import { CARD_SIZE, PILL_BOTTOM, PILL_SIDE, type CardFormat, type cardValues } from './share-card-core'

interface Props {
  photoUri: string
  values: ReturnType<typeof cardValues>
  format: CardFormat
  /** Fires once the photo is loaded and the card is laid out for the current format. */
  onReady: () => void
  /** The photo could not be loaded; the card never becomes ready. */
  onError: (e: unknown) => void
}

const WHITE = brandDark.ink

/**
 * The share image: the meal photo filling the frame and one dark pill with the macros.
 * It is exported as a picture, so nothing here follows the app theme or the system text size.
 * Laid out at export size (1080 device pixels wide) so a capture is sharp; the screen shows it scaled down.
 */
export const ShareCard = forwardRef<View, Props>(function ShareCard({ photoUri, values, format, onReady, onError }, ref) {
  const width = CARD_SIZE[format].width / PixelRatio.get()
  // Points per export pixel: every size below is given in export pixels.
  const s = width / CARD_SIZE[format].width
  const loaded = useRef(false)
  const laidOut = useRef<CardFormat | null>(null)
  // Switching format re-lays the card out without reloading the photo, so ready waits for both.
  const fire = () => {
    if (loaded.current && laidOut.current === format) onReady()
  }
  const text = (size: number, color: string, weight: TextStyle['fontWeight']): TextStyle => ({
    fontSize: size * s,
    lineHeight: Math.round(size * 1.15 * s),
    color,
    fontWeight: weight,
    includeFontPadding: false,
    fontVariant: ['tabular-nums'],
  })
  const value = (size: number, color = WHITE) => text(size, color, '700')
  const label = (color = WHITE) => text(32, color, '600')

  return (
    <View
      ref={ref}
      collapsable={false}
      onLayout={() => {
        laidOut.current = format
        fire()
      }}
      accessible
      accessibilityLabel={`Share image: ${values.protein} grams protein, ${values.kcal} kilocalories, ${values.carbs} grams carbs, ${values.fat} grams fat`}
      style={{ width, height: CARD_SIZE[format].height * s, backgroundColor: brandDark.canvas, overflow: 'hidden' }}
    >
      <Image
        source={{ uri: photoUri }}
        resizeMode="cover"
        style={StyleSheet.absoluteFill}
        onLoad={() => {
          loaded.current = true
          fire()
        }}
        onError={(e) => onError(e.nativeEvent.error)}
      />
      <View
        style={[
          styles.pill,
          {
            bottom: PILL_BOTTOM[format] * s,
            left: PILL_SIDE * s,
            right: PILL_SIDE * s,
            borderRadius: 44 * s,
            paddingHorizontal: 44 * s,
            paddingVertical: 28 * s,
            gap: 40 * s,
          },
        ]}
      >
        {/* Each figure stacks over its label, so a 3-digit protein and a 4-digit kcal still fit one row. */}
        <View>
          <Text allowFontScaling={false} style={value(84)}>
            {values.protein}
          </Text>
          <Text allowFontScaling={false} style={label(brandDark.protein)}>
            g protein
          </Text>
        </View>
        <View>
          <Text allowFontScaling={false} style={value(48)}>
            {values.kcal}
          </Text>
          <Text allowFontScaling={false} style={label()}>
            kcal
          </Text>
        </View>
        <View>
          <Text allowFontScaling={false} style={value(48, brandDark.carbs)}>
            {values.carbs}g
          </Text>
          <Text allowFontScaling={false} style={label(brandDark.carbs)}>
            carbs
          </Text>
        </View>
        <View>
          <Text allowFontScaling={false} style={value(48, brandDark.fat)}>
            {values.fat}g
          </Text>
          <Text allowFontScaling={false} style={label(brandDark.fat)}>
            fat
          </Text>
        </View>
        <Text allowFontScaling={false} style={[label('rgba(255,255,255,0.7)'), styles.mark]}>
          FreeBulk
        </Text>
      </View>
    </View>
  )
})

const styles = StyleSheet.create({
  pill: { position: 'absolute', flexDirection: 'row', alignItems: 'flex-end', backgroundColor: 'rgba(11,11,15,0.72)' },
  mark: { marginLeft: 'auto' },
})
