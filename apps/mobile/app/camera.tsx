import { CameraView, useCameraPermissions } from 'expo-camera'
import { Image } from 'expo-image'
import { setStatusBarStyle } from 'expo-status-bar'
import { router, useFocusEffect, useLocalSearchParams, type Href } from 'expo-router'
import { useCallback, useEffect, useRef, useState } from 'react'
import { AppState, Linking, Platform, Pressable, ScrollView, StyleSheet, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { PhotoScanNotice } from '../src/components/PhotoScanNotice'
import { useAddGlass } from '../src/features/home/water'
import { autoSave } from '../src/photos/gallery'
import { pickPhotos } from '../src/photos/pick'
import { addShots, CAMERA_HINT, CAMERA_MORE, CAMERA_WAYS, LABEL_HINT, slotsLeft, type Shot } from '../src/scan/camera-core'
import { addLabelPhoto, canDescribeWithAi, startScan } from '../src/scan/orchestrator'
import { setPhase } from '../src/scan/store'
import { areaColor } from '../src/theme/area'
import { useMotionScale, useTheme } from '../src/theme/ThemeProvider'
import { cameraChrome, MIN_TAP_TARGET } from '../src/theme/tokens'
import { ADD_ACTIONS } from '../src/ui/addActions'
import { Button } from '../src/ui/Button'
import { GlassSurface } from '../src/ui/GlassSurface'
import { Icon, type SymbolName } from '../src/ui/Icon'
import { Text } from '../src/ui/Text'
import { UndoBar } from '../src/ui/UndoBar'
import { named } from '../src/diagnostics/errors'

/**
 * Capture.
 *
 * SPEC-accuracy-engine.md §1.1 stages 0 and 1.
 *
 * THE SHUTTER ALWAYS SUCCEEDS. It writes a draft row before anything else can
 * fail — no key, no network, no model, no permission to analyze. A capture that
 * fails because the network is down loses the user's meal, and losing a meal is
 * unrecoverable in a way that a wrong number never is.
 *
 * Everything after the shutter — preprocessing, the model call, the pipeline —
 * lives in src/scan/orchestrator.ts and runs behind the result screen's
 * progress states. This screen's whole job is to hand off and get out of the
 * way fast.
 *
 * One camera, no modes: the shutter collects up to MAX_SCAN_PHOTOS photos (the
 * meal, then a pack or its nutrition table) and Done scans them together. With
 * `addTo` it takes one label photo for the scan under review and goes back.
 */
export default function Camera() {
  const theme = useTheme()
  const motion = useMotionScale()
  const insets = useSafeAreaInsets()
  const { addTo } = useLocalSearchParams<{ addTo?: string }>()
  const [permission, requestPermission, getPermission] = useCameraPermissions()
  const cameraRef = useRef<CameraView>(null)
  const [busy, setBusy] = useState(false)
  // The state alone cannot stop a second tap that lands before the re-render.
  const busyRef = useRef(false)
  const [pickError, setPickError] = useState<string | null>(null)
  const [shots, setShots] = useState<Shot[]>([])
  // The ways row shows Log Workout, Log Weight, Log Sleep and Add Water after "More" once it is tapped.
  const [more, setMore] = useState(false)
  // Add Water has no screen: it adds a glass here, with the undo bar above the controls, and the camera stays.
  const addGlass = useAddGlass()
  const go = (w: { href: Href | null }) => {
    if (w.href) router.replace(w.href)
    else addGlass()
  }
  const [controlsH, setControlsH] = useState(0)

  // No AI key: a scan would fail after the shutter, so say so up front.
  const [noKey, setNoKey] = useState(false)

  // On focus, not once: coming back from Set Up Photo Scan must drop the card.
  // Light clock and battery over the video, in light mode too, only while the camera is in front.
  useFocusEffect(
    useCallback(() => {
      setStatusBarStyle('light')
      return () => setStatusBarStyle('auto')
    }, []),
  )
  useFocusEffect(
    useCallback(() => {
      void canDescribeWithAi()
        .then((hasKey) => setNoKey(!hasKey))
        .catch(() => {})
    }, []),
  )

  // Coming back from Settings: re-read the permission instead of showing a stale "denied".
  useEffect(() => {
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') void getPermission()
    })
    return () => sub.remove()
  }, [getPermission])

  async function whileBusy(work: () => Promise<void>) {
    if (busyRef.current) return
    busyRef.current = true
    setBusy(true)
    try {
      await work()
    } finally {
      busyRef.current = false
      setBusy(false)
    }
  }

  const full = slotsLeft(shots) === 0
  const removeShot = (i: number) => setShots((prev) => prev.filter((_, j) => j !== i))

  // Add mode: the photo joins the scan under review, which owns everything after.
  function addLabel(uri: string) {
    if (!addTo) return
    void addLabelPhoto(addTo, uri)
    router.back()
  }

  function scan() {
    const first = shots[0]
    if (!first || busyRef.current) return
    // The screen is leaving: a second tap on Done must not start a second scan.
    busyRef.current = true
    // The draft exists from this moment. Everything after can fail safely.
    setPhase({ kind: 'captured', photoUri: first.uri, mode: 'meal' })

    // Navigate NOW. Preprocessing, the model call and the pipeline all run
    // behind the result screen's progress states.
    router.replace('/result')
    void startScan(shots.map((x) => x.uri))
    void autoSave(first.source, 'meal', first.uri)
  }

  function chooseFromGallery() {
    void whileBusy(async () => {
      setPickError(null)
      try {
        if (addTo) {
          const [uri] = await pickPhotos(1)
          if (uri) addLabel(uri)
          return
        }
        const uris = await pickPhotos(slotsLeft(shots))
        setShots((prev) => addShots(prev, uris.map((uri) => ({ uri, source: 'gallery' as const }))))
      } catch (e) {
        setPickError(named('PHOTO-PICK', "Couldn't open that photo. Try another one.", e))
      }
    })
  }

  if (!permission) return <View style={{ flex: 1, backgroundColor: cameraChrome.black }} />

  if (!permission.granted) {
    // Once the system will not ask again, only Settings can turn the camera on.
    const blocked = !permission.canAskAgain
    return (
      <>
        <ScrollView
          style={{ flex: 1, backgroundColor: theme.bg }}
          contentContainerStyle={[styles.permission, { paddingTop: insets.top, paddingBottom: insets.bottom + 24 }]}
        >
          <View style={styles.permissionBody}>
            <Icon name="camera" size={56} color={theme.textFaint} />
            <Text variant="title2" align="center" style={{ marginTop: 16 }}>
              {blocked ? 'Camera Access Is Off' : 'FreeBulk Needs Your Camera'}
            </Text>
            <Text variant="body" tone="secondary" align="center" style={{ marginTop: 8 }}>
              {blocked
                ? 'Turn on Camera for FreeBulk in Settings to scan meals and nutrition labels. You can search for a food without it.'
                : 'Photos stay on your device unless you chose a cloud provider during setup, or you share or save one yourself.'}
            </Text>
            {pickError ? (
              <Text variant="footnote" tone="secondary" align="center" style={{ marginTop: 16 }}>
                {pickError}
              </Text>
            ) : null}
          </View>
          <View style={{ gap: 12, alignSelf: 'stretch' }}>
            {shots.length > 0 ? (
              <>
                <Tray shots={shots} onRemove={removeShot} />
                <Button title={shots.length === 1 ? 'Scan 1 Photo' : `Scan ${shots.length} Photos`} onPress={scan} disabled={busy} block />
              </>
            ) : null}
            {blocked ? (
              <Button title="Open Settings" onPress={() => void Linking.openSettings()} block />
            ) : (
              <Button title="Allow Camera" onPress={() => void requestPermission()} block />
            )}
            <Button
              title={addTo ? 'Choose a Photo' : 'Choose Photos'}
              variant="secondary"
              onPress={chooseFromGallery}
              disabled={busy || full}
              block
            />
            {/* Every other way to log stays one tap away without the camera. */}
            {addTo
              ? null
              : [...CAMERA_WAYS, ...CAMERA_MORE].map((w) => (
                  <Button
                    key={w.key}
                    title={ADD_ACTIONS.find((a) => a.key === w.key)?.label ?? w.label}
                    variant="secondary"
                    onPress={() => go(w)}
                    block
                  />
                ))}
            <Button title="Not Now" variant="plain" onPress={() => router.back()} block />
          </View>
        </ScrollView>
        <UndoBar />
      </>
    )
  }

  function capture() {
    void whileBusy(async () => {
      if (!addTo && slotsLeft(shots) === 0) return
      const shot = await cameraRef.current?.takePictureAsync({ quality: 1, skipProcessing: false })
      if (!shot?.uri) return
      if (addTo) addLabel(shot.uri)
      else setShots((prev) => addShots(prev, [{ uri: shot.uri, source: 'camera' }]))
    })
  }

  const hasShots = !addTo && shots.length > 0
  const shutterOff = busy || (!addTo && full)

  return (
    <View style={{ flex: 1, backgroundColor: cameraChrome.black }}>
      <CameraView
        ref={cameraRef}
        style={StyleSheet.absoluteFill}
        facing="back"
      />

      <View style={[styles.top, { top: insets.top + 8 }]}>
        <Pressable
          onPress={() => router.back()}
          accessibilityRole="button"
          accessibilityLabel="Close camera"
          hitSlop={8}
          style={({ pressed }) => ({ opacity: pressed ? 0.6 : 1 })}
        >
          <GlassSurface style={styles.round}>
            <Icon name="close" size={18} color={cameraChrome.label} weight="semibold" />
          </GlassSurface>
        </Pressable>
        <GlassSurface style={styles.hint} interactive={false}>
          <Text variant="footnote" weight="600" color={cameraChrome.label} numberOfLines={pickError ? 6 : 2} align="center" maxFontSizeMultiplier={1.6}>
            {pickError ?? (addTo ? LABEL_HINT : CAMERA_HINT)}
          </Text>
        </GlassSurface>
        <View style={styles.round} />
      </View>

      <View
        style={[styles.bottom, { paddingBottom: Math.max(insets.bottom, 16) + 8 }]}
        onLayout={(e) => setControlsH(e.nativeEvent.layout.height)}
      >
        {noKey ? (
          <View style={styles.setup}>
            <PhotoScanNotice />
          </View>
        ) : null}
        {addTo ? null : hasShots ? (
          <Tray shots={shots} onRemove={removeShot} />
        ) : (
          // Wraps onto a second line on a narrow screen, so every way (and More) is on screen from 360 dp up.
          <View style={styles.ways}>
            {CAMERA_WAYS.map((w) => (
              <WayPill
                key={w.key}
                label={w.label}
                accessibilityLabel={fullLabel(w.key, w.label)}
                icon={w.icon}
                iconColor={areaColor(theme, w.area)}
                onPress={() => router.replace(w.href)}
              />
            ))}
            <WayPill label="More" icon="ellipsis" accessibilityLabel="More ways to log" expanded={more} onPress={() => setMore((m) => !m)} />
            {more
              ? CAMERA_MORE.map((w) => (
                  <WayPill
                    key={w.key}
                    label={w.label}
                    accessibilityLabel={fullLabel(w.key, w.label)}
                    icon={w.icon}
                    iconColor={areaColor(theme, w.area)}
                    onPress={() => go(w)}
                  />
                ))
              : null}
          </View>
        )}

        <View style={styles.shutterRow}>
          <View style={styles.shutterSlot}>
            <Pressable
              onPress={chooseFromGallery}
              disabled={shutterOff}
              accessibilityRole="button"
              accessibilityLabel={addTo ? 'Choose a photo' : 'Choose photos'}
              hitSlop={8}
              style={({ pressed }) => ({ opacity: shutterOff ? 0.5 : pressed ? 0.6 : 1 })}
            >
              <GlassSurface style={styles.round}>
                <Icon name="photo" size={20} color={cameraChrome.label} weight="semibold" />
              </GlassSurface>
            </Pressable>
          </View>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={hasShots ? 'Add Photo' : 'Take Photo'}
            onPress={capture}
            disabled={shutterOff}
            style={({ pressed }) => [
              styles.shutter,
              { transform: [{ scale: pressed && motion ? 0.92 : 1 }] },
              shutterOff && { opacity: 0.5 },
            ]}
          >
            <View style={styles.shutterInner} />
          </Pressable>
          <View style={[styles.shutterSlot, { alignItems: 'flex-end' }]}>
            {hasShots ? <Button title="Done" onPress={scan} disabled={busy} /> : null}
          </View>
        </View>
      </View>
      {/* Above the ways row and the shutter, which sit where the bar would otherwise go. */}
      <UndoBar bottomOffset={Math.max(0, controlsH - insets.bottom)} />
    </View>
  )
}

/** The pill's name as the "+" menu says it, e.g. "Search Foods" for "Search". */
const fullLabel = (key: string, label: string) => ADD_ACTIONS.find((a) => a.key === key)?.label ?? label

/** One glass pill of the camera's ways row. */
function WayPill({
  label,
  icon,
  iconColor = cameraChrome.label,
  onPress,
  accessibilityLabel,
  expanded,
}: {
  label: string
  icon: SymbolName
  /** The way's area colour; More keeps the chrome's label colour. */
  iconColor?: string
  onPress: () => void
  accessibilityLabel: string
  expanded?: boolean
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      {...(expanded === undefined ? {} : { accessibilityState: { expanded } })}
      onPress={onPress}
      style={({ pressed }) => ({ opacity: pressed ? 0.6 : 1 })}
    >
      <GlassSurface style={styles.wayPill}>
        <Icon name={icon} size={16} color={iconColor} weight="semibold" />
        <Text variant="footnote" weight="600" color={cameraChrome.label} maxFontSizeMultiplier={1.3} numberOfLines={1}>
          {label}
        </Text>
      </GlassSurface>
    </Pressable>
  )
}

/** The photos of this scan, each removable. Used on the camera and on the no-permission screen. */
function Tray({ shots, onRemove }: { shots: readonly Shot[]; onRemove: (i: number) => void }) {
  return (
    <View style={styles.tray}>
      {shots.map((shot, i) => (
        <View key={`${i}-${shot.uri}`} style={styles.thumbWrap}>
          <Image source={{ uri: shot.uri }} style={styles.thumb} contentFit="cover" accessibilityIgnoresInvertColors />
          <Pressable
            onPress={() => onRemove(i)}
            accessibilityRole="button"
            accessibilityLabel={`Remove photo ${i + 1}`}
            style={({ pressed }) => [styles.remove, { opacity: pressed ? 0.6 : 1 }]}
          >
            <View style={styles.removeBadge}>
              <Icon name="close" size={12} color={cameraChrome.label} weight="semibold" />
            </View>
          </Pressable>
        </View>
      ))}
    </View>
  )
}

const styles = StyleSheet.create({
  permission: { flexGrow: 1, paddingHorizontal: 24, alignItems: 'center' },
  permissionBody: { flex: 1, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 12 },
  top: {
    position: 'absolute',
    left: 16,
    right: 16,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
  },
  round: {
    width: MIN_TAP_TARGET,
    height: MIN_TAP_TARGET,
    borderRadius: MIN_TAP_TARGET / 2,
    alignItems: 'center',
    justifyContent: 'center',
  },
  hint: { flexShrink: 1, paddingHorizontal: 14, paddingVertical: 9, borderRadius: 20, borderCurve: 'continuous' },
  bottom: { position: 'absolute', left: 0, right: 0, bottom: 0, alignItems: 'center', gap: 20 },
  setup: { alignSelf: 'stretch', marginHorizontal: 16 },
  ways: { alignSelf: 'stretch', flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'center', gap: 8, paddingHorizontal: 16 },
  wayPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: Platform.OS === 'ios' ? 12 : 14,
    minHeight: MIN_TAP_TARGET,
    borderRadius: 999,
  },
  tray: { flexDirection: 'row', justifyContent: 'center', gap: 4, paddingHorizontal: 16 },
  // The padding keeps the remove button's tap area inside this view (Android drops touches outside a parent).
  thumbWrap: { paddingTop: 12, paddingRight: 12 },
  thumb: { width: 48, height: 48, borderRadius: 10, borderCurve: 'continuous' },
  remove: {
    position: 'absolute',
    top: 0,
    right: 0,
    width: MIN_TAP_TARGET,
    height: MIN_TAP_TARGET,
    alignItems: 'flex-end',
    justifyContent: 'flex-start',
  },
  removeBadge: {
    width: 24,
    height: 24,
    borderRadius: 12,
    backgroundColor: cameraChrome.black,
    borderWidth: 1.5,
    borderColor: cameraChrome.label,
    alignItems: 'center',
    justifyContent: 'center',
  },
  shutterRow: { height: 84, alignSelf: 'stretch', paddingHorizontal: 24, flexDirection: 'row', alignItems: 'center' },
  shutterSlot: { flex: 1, alignItems: 'flex-start', justifyContent: 'center' },
  shutter: {
    width: 78,
    height: 78,
    borderRadius: 39,
    borderWidth: 5,
    borderColor: cameraChrome.shutterRing,
    alignItems: 'center',
    justifyContent: 'center',
  },
  shutterInner: { width: 62, height: 62, borderRadius: 31, backgroundColor: cameraChrome.shutterFill },
})
