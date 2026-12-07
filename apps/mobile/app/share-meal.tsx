import * as Sharing from 'expo-sharing'
import { router, useLocalSearchParams } from 'expo-router'
import { useEffect, useRef, useState } from 'react'
import { PixelRatio, StyleSheet, useWindowDimensions, View } from 'react-native'
import { captureRef, releaseCapture } from 'react-native-view-shot'
import { named } from '../src/diagnostics/errors'
import { CAN_SAVE, savePhoto } from '../src/photos/gallery'
import { ShareCard } from '../src/photos/ShareCard'
import { cardValues, CARD_SIZE, previewScale, type CardFormat } from '../src/photos/share-card-core'
import { Button } from '../src/ui/Button'
import { Notice } from '../src/ui/Notice'
import { ScrollScreen } from '../src/ui/ScrollScreen'
import { Segmented } from '../src/ui/Segmented'
import { SheetActions } from '../src/ui/SheetActions'
import { UndoBar } from '../src/ui/UndoBar'

/** Delete a capture's temp file; errors are ignored because the OS clears its temp folder anyway. */
function release(uri: string | null) {
  if (!uri) return
  try {
    releaseCapture(uri)
  } catch {
    /* already gone */
  }
}

const FORMATS = [
  { value: 'story', label: 'Story' },
  { value: 'post', label: 'Post' },
] as const

/** A meal photo with its macros, as an Instagram Story or Post image, for the share sheet or the gallery. */
export default function ShareMeal() {
  const params = useLocalSearchParams<{ photoUri: string; kcal: string; protein: string; carbs: string; fat: string }>()
  const values = cardValues({
    kcal: Number(params.kcal),
    protein_g: Number(params.protein),
    carbs_g: Number(params.carbs),
    fat_g: Number(params.fat),
  })
  const [format, setFormat] = useState<CardFormat>('story')
  // The format the card last reported ready for: a format switch is not ready until it lays out again.
  const [readyFor, setReadyFor] = useState<CardFormat | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const card = useRef<View>(null)
  // The last image handed to Share. Android's share sheet can return before the target app has read it,
  // so it is deleted before the next capture or when this screen closes, not straight after Share.
  const lastShared = useRef<string | null>(null)
  useEffect(() => () => release(lastShared.current), [])
  const screen = useWindowDimensions()
  // shortcut: the Story card takes at most 55% of the window height, leaving room for the sheet header and controls; measure the space if a device clips it.
  const width = Math.min(screen.width - 32, (screen.height * 0.55 * CARD_SIZE.story.width) / CARD_SIZE.story.height)
  // The card is laid out at export size and shown shrunk into a clipped box of the preview's size.
  const ratio = PixelRatio.get()
  const scale = previewScale(format, width, screen.height * 0.55, ratio)
  const cardWidth = CARD_SIZE[format].width / ratio
  const cardHeight = CARD_SIZE[format].height / ratio
  const disabled = readyFor !== format || busy

  /** Capture the card at its own size (1080 px wide on both platforms) and hand it on. */
  async function run(then: (uri: string) => Promise<unknown>, keep: boolean) {
    if (disabled) return
    setBusy(true)
    setError(null)
    release(lastShared.current)
    lastShared.current = null
    let uri: string | null = null
    try {
      uri = await captureRef(card, { format: 'jpg', quality: 0.9, result: 'tmpfile' })
      if (keep) lastShared.current = uri
      await then(uri)
    } catch (e) {
      setError(named('SHARE-CARD', 'Could not make the share image.', e))
    } finally {
      if (!keep) release(uri)
      setBusy(false)
    }
  }

  return (
    <>
      <SheetActions cancel={{ label: 'Close', onPress: () => router.back() }} />
      <ScrollScreen contentContainerStyle={styles.content}>
        <View style={{ width: cardWidth * scale, height: cardHeight * scale, overflow: 'hidden' }}>
          {/* Scaled from the top-left corner so the shrunk card fills the box instead of shrinking toward its centre. */}
          <View style={{ width: cardWidth, height: cardHeight, transform: [{ scale }], transformOrigin: 'top left' }}>
            <ShareCard
              ref={card}
              photoUri={params.photoUri}
              values={values}
              format={format}
              onReady={() => setReadyFor(format)}
              onError={(e) => setError(named('SHARE-CARD', 'Could not load the photo.', e))}
            />
          </View>
        </View>
        <Segmented<CardFormat> options={FORMATS} value={format} onChange={(f) => (busy ? undefined : setFormat(f))} accessibilityLabel="Image size" />
        {error ? <Notice tone="neutral">{error}</Notice> : null}
        <View style={styles.actions}>
          {CAN_SAVE ? (
            <View style={styles.action}>
              <Button title="Save Image" variant="secondary" onPress={() => void run((uri) => savePhoto(uri, 'Saved to Photos'), false)} disabled={disabled} block />
            </View>
          ) : null}
          <View style={styles.action}>
            <Button
              title="Share"
              onPress={() =>
                void run((uri) => Sharing.shareAsync(uri, { mimeType: 'image/jpeg', UTI: 'public.jpeg', dialogTitle: 'Share Meal' }), true)
              }
              disabled={disabled}
              block
            />
          </View>
        </View>
      </ScrollScreen>
      <UndoBar />
    </>
  )
}

const styles = StyleSheet.create({
  content: { paddingHorizontal: 16, paddingTop: 12, gap: 16, alignItems: 'center' },
  actions: { flexDirection: 'row', gap: 12, alignSelf: 'stretch' },
  action: { flex: 1 },
})
