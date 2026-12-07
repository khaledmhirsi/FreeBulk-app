import { Fragment, memo, useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react'
import { Pressable, View, type GestureResponderEvent } from 'react-native'
import Animated, {
  cancelAnimation,
  Easing,
  interpolateColor,
  useAnimatedProps,
  useAnimatedStyle,
  useSharedValue,
  withRepeat,
  withSequence,
  withTiming,
  type SharedValue,
} from 'react-native-reanimated'
import Svg, { ClipPath, Defs, G, Path, Rect } from 'react-native-svg'
import { useMotionScale, useTheme } from '../../theme/ThemeProvider'
import { dimmedFill, mixHex, stepFill, stepLip } from '../../theme/muscle'
import { palette } from '../../theme/tokens'
import { haptics } from '../../ui/haptics'
import { Icon } from '../../ui/Icon'
import { Text } from '../../ui/Text'
import { BODY_ART, type ArtView } from './body-art'
import { FIGURE_GAP, HIT_RADIUS, figureWidth, regionBottom, regionCentre, regionTop, resolveTap } from './body-hit-core'
import type { Step } from './muscle-map-core'
import type { Region } from './muscles'

export interface BodyMapProps {
  /** Figure height in pt. */
  height: number
  steps: Partial<Record<Region, Step>>
  /** Drawn at R5 with a white inner line; the rest dim. */
  selected?: ReadonlySet<Region>
  /** Keeps its own step; the rest dim. */
  isolated?: Region | null
  /** Secondaries of ticked lifts: a dashed link-colour outline. */
  dashed?: ReadonlySet<Region>
  /** Pulse their fill to the blink peak and back every 2 s; with Reduce Motion, a still white inner line instead. */
  blink?: ReadonlySet<Region>
  /** A 500 ms brightness flash on these muscles' fill each time `key` changes. Nothing with Reduce Motion. */
  flash?: { regions: readonly Region[]; key: number }
  /** Each region rises to R5 from its bottom edge, one after another, each time `key` changes; `slow` for a milestone. Instant with Reduce Motion. */
  fill?: { regions: readonly Region[]; slow: boolean; key: number }
  /** Shown in its own 32 pt strip above the figures. */
  tag?: { text: string; checked: boolean } | null
  onTap?: (region: Region) => void
  onLongPress?: (region: Region) => void
  /** The first-tap coach: the tap ring pulses twice at this region's centre. Nothing with Reduce Motion. */
  coachAt?: Region | null
  /** Scales the figure row only (top centre), never the tag strip: for a resize animation. Taps stay in unscaled pt. */
  figureScale?: SharedValue<number>
  accessibilityLabel: string
}

const [VX, VY, VW, VH] = BODY_ART.viewBox
const VIEW_BOX = BODY_ART.viewBox.join(' ')
const LIP = `translate(0 ${BODY_ART.lip})`
const VIEWS = [BODY_ART.front, BODY_ART.back] as const
export const TAG_STRIP = 32
/** One coach pulse; the coach is two. */
export const COACH_PULSE_MS = 700
const MISS_MS = 1200
const RING_R = 28
const RING_MS = 300
const MISS_TAG = { text: 'Tap a muscle', checked: false }
/** Half of a blink: up to the peak, then back (withRepeat reverses), so one cycle is 2 s. */
const BLINK_HALF_MS = 1000
const FLASH_UP_MS = 150
const FLASH_DOWN_MS = 350
/** [stagger, one region's rise] in ms. */
const FILL_MS = { fast: [80, 450], slow: [160, 900] } as const
const AnimatedPressable = Animated.createAnimatedComponent(Pressable)
/** A screen reader's activation carries no point: no ring, no miss tag, no muscle. */
const noPoint = (e: GestureResponderEvent) => !Number.isFinite(e.nativeEvent.locationX) || !Number.isFinite(e.nativeEvent.locationY)
const AnimatedPath = Animated.createAnimatedComponent(Path)
const AnimatedRect = Animated.createAnimatedComponent(Rect)

export function BodyMap({
  height,
  steps,
  selected,
  isolated,
  dashed,
  blink,
  flash,
  fill,
  tag,
  onTap,
  onLongPress,
  coachAt,
  figureScale,
  accessibilityLabel,
}: BodyMapProps) {
  const theme = useTheme()
  const motionScale = useMotionScale()
  const width = figureWidth(height)
  /** viewBox units per pt: stroke widths are given in pt and drawn in viewBox units. */
  const u = VH / height

  const [missing, setMissing] = useState(false)
  const missTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  useEffect(() => () => clearTimeout(missTimer.current ?? undefined), [])

  const ringX = useSharedValue(0)
  const ringY = useSharedValue(0)
  const ringT = useSharedValue(1)
  const ringStyle = useAnimatedStyle(() => ({
    left: ringX.value - RING_R,
    top: ringY.value - RING_R,
    opacity: 1 - ringT.value,
    transform: [{ scale: ringT.value }],
  }))
  const figureStyle = useAnimatedStyle(() => ({ transform: [{ scale: figureScale?.value ?? 1 }] }))

  useEffect(() => {
    if (!coachAt || motionScale === 0) return
    const c = regionCentre(coachAt, { height })
    ringX.value = c.x
    ringY.value = c.y
    const pulse = () => withTiming(1, { duration: COACH_PULSE_MS, easing: Easing.out(Easing.cubic) })
    ringT.value = withSequence(withTiming(0, { duration: 0 }), pulse(), withTiming(0, { duration: 0 }), pulse())
  }, [coachAt, height, motionScale, ringT, ringX, ringY])

  // One clock for every blinking muscle. Shared values are stable, so the memoised shapes never re-render per frame.
  const blinkT = useSharedValue(0)
  const blinking = (blink?.size ?? 0) > 0 && motionScale !== 0
  useEffect(() => {
    if (!blinking) return
    blinkT.value = withRepeat(withTiming(1, { duration: BLINK_HALF_MS, easing: Easing.inOut(Easing.ease) }), -1, true)
    return () => {
      cancelAnimation(blinkT)
      blinkT.value = 0
    }
  }, [blinking, blinkT])

  // The flash shares the blink's fill-only path: its own clock, rising then falling once per key.
  const flashT = useSharedValue(0)
  const flashKey = flash?.key
  useEffect(() => {
    if (flashKey === undefined || motionScale === 0) return
    flashT.value = withSequence(
      withTiming(0, { duration: 0 }),
      withTiming(1, { duration: FLASH_UP_MS, easing: Easing.out(Easing.quad) }),
      withTiming(0, { duration: FLASH_DOWN_MS, easing: Easing.in(Easing.quad) }),
    )
  }, [flashKey, motionScale, flashT])

  // The fill runs on one clock in ms; each region reads its own window of it, so the shapes never re-render per frame.
  const fillT = useSharedValue(0)
  const fillKey = fill?.key
  const [stagger, rise] = FILL_MS[fill?.slow ? 'slow' : 'fast']
  const fillMs = Math.max(0, (fill?.regions.length ?? 0) - 1) * stagger + rise
  useEffect(() => {
    if (fillKey === undefined) return
    cancelAnimation(fillT)
    fillT.value = motionScale === 0 ? fillMs : 0
    if (motionScale !== 0) fillT.value = withTiming(fillMs, { duration: fillMs, easing: Easing.linear })
  }, [fillKey, fillMs, motionScale, fillT])

  const resolve = (e: GestureResponderEvent): Region | null => {
    const region = resolveTap(e.nativeEvent.locationX, e.nativeEvent.locationY, { height })
    if (region === null) {
      clearTimeout(missTimer.current ?? undefined)
      setMissing(true)
      missTimer.current = setTimeout(() => setMissing(false), MISS_MS)
    }
    return region
  }

  const onPress = (e: GestureResponderEvent) => {
    if (noPoint(e)) return
    if (motionScale !== 0) {
      ringX.value = e.nativeEvent.locationX
      ringY.value = e.nativeEvent.locationY
      ringT.value = 0
      ringT.value = withTiming(1, { duration: RING_MS, easing: Easing.out(Easing.cubic) })
    }
    const region = resolve(e)
    if (region && onTap) {
      haptics.selection()
      onTap(region)
    }
  }

  const longPress = onLongPress
    ? (e: GestureResponderEvent) => {
        if (noPoint(e)) return
        const region = resolve(e)
        if (region) {
          haptics.selection()
          onLongPress(region)
        }
      }
    : undefined

  const shown = missing ? MISS_TAG : tag
  const dim = (selected?.size ?? 0) > 0 || isolated != null
  const m = theme.muscle
  const isPicked = (r: Region) => selected?.has(r) ?? false

  return (
    // The side slop sits inside this box, so no ancestor of exactly the figures' width drops it (iOS treats
    // a view without overflowing children as clipping for hit tests). Layout footprint is unchanged.
    <View style={{ marginHorizontal: -HIT_RADIUS, paddingHorizontal: HIT_RADIUS }}>
      <View
        style={{ height: TAG_STRIP, alignItems: 'center', justifyContent: 'center' }}
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
      >
        {shown ? (
          <View
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              gap: 4,
              paddingHorizontal: 10,
              paddingVertical: 4,
              borderRadius: 10,
              backgroundColor: theme.text,
            }}
          >
            {shown.checked ? <Icon name="check" size={13} color={theme.bgElevated} weight="bold" /> : null}
            <Text variant="footnote" weight="600" color={theme.bgElevated} numberOfLines={1} maxFontSizeMultiplier={1.3}>
              {shown.text}
            </Text>
          </View>
        ) : null}
      </View>
      <AnimatedPressable
        onPress={onPress}
        onLongPress={longPress}
        // No bottom slop: a sheet or panel sits below on the picker. Slop touches give negative locationX/Y.
        hitSlop={{ left: HIT_RADIUS, right: HIT_RADIUS, top: HIT_RADIUS }}
        accessible
        accessibilityRole="image"
        accessibilityLabel={accessibilityLabel}
        style={[{ width: 2 * width + FIGURE_GAP, height, transformOrigin: 'top' }, figureStyle]}
      >
        {/* No touch target inside, so locationX/Y stay relative to the front figure's top-left. */}
        <View pointerEvents="none" style={{ flexDirection: 'row', gap: FIGURE_GAP }}>
          {VIEWS.map((view, i) => (
            <Figure
              key={i}
              view={view}
              width={width}
              height={height}
              u={u}
              outline={m.outline}
              skin={m.skin}
            >
              {/* Selected last (stable sort), so neighbours never cover their outline and white line. */}
              {[...view.regions].sort((a, b) => Number(isPicked(a.region)) - Number(isPicked(b.region))).map(({ region, d }) => {
                const step = steps[region] ?? 0
                const picked = isPicked(region)
                const faded = dim && !picked && region !== isolated
                const blinks = blink?.has(region) ?? false
                const order = fill?.regions.indexOf(region) ?? -1
                return (
                  <Fragment key={region}>
                    <RegionShape
                      d={d}
                      fill={picked ? stepFill(theme, 5) : faded ? dimmedFill(theme, step) : stepFill(theme, step)}
                      lip={
                        picked
                          ? stepLip(theme, 5)
                          : faded
                            ? mixHex(stepLip(theme, step), m.unfilledLip, m.dimKeep)
                            : stepLip(theme, step)
                      }
                      outline={m.outline}
                      picked={picked}
                      inner={picked || (blinks && motionScale === 0)}
                      blinkT={motionScale === 0 ? null : blinks ? blinkT : flash?.regions.includes(region) ? flashT : null}
                      blinkTo={m.blinkPeak}
                      u={u}
                    />
                    {order >= 0 ? (
                      <RiseFill
                        d={d}
                        fill={stepFill(theme, 5)}
                        lip={stepLip(theme, 5)}
                        outline={m.outline}
                        u={u}
                        t={fillT}
                        start={order * stagger}
                        ms={rise}
                        top={regionTop(region, { height: VH }) + VY}
                        bottom={regionBottom(region, { height: VH }) + VY}
                      />
                    ) : null}
                  </Fragment>
                )
              })}
              {dashed
                ? view.regions
                    .filter(({ region }) => dashed.has(region))
                    .flatMap(({ region, d }) =>
                      d.map((p, j) => (
                        <Path
                          key={`${region}-${j}`}
                          d={p}
                          fill="none"
                          stroke={theme.link}
                          strokeWidth={2 * u}
                          strokeDasharray={`${4 * u} ${3 * u}`}
                          strokeLinejoin="round"
                        />
                      )),
                    )
                : null}
            </Figure>
          ))}
          <Animated.View
            style={[
              {
                position: 'absolute',
                width: 2 * RING_R,
                height: 2 * RING_R,
                borderRadius: RING_R,
                borderWidth: 2.5,
                borderColor: theme.link,
              },
              ringStyle,
            ]}
          />
        </View>
      </AnimatedPressable>
    </View>
  )
}

/** One figure: the static outline and skin layers are memoised; only the region fills (children) change. */
function Figure({
  view,
  width,
  height,
  u,
  outline,
  skin,
  children,
}: {
  view: ArtView
  width: number
  height: number
  u: number
  outline: string
  skin: string
  children: ReactNode
}) {
  const base = useMemo(
    () => (
      <>
        {/* 5 pt stroke on every shape and its lip, so 2.5 pt of outline shows outside the body. */}
        <G fill={outline} stroke={outline} strokeWidth={5 * u} strokeLinejoin="round">
          <Path d={view.underlay} />
          {view.skin.flatMap(([part, ds]) => ds.map((d, j) => <Path key={`s-${part}-${j}`} d={d} />))}
          {view.regions.flatMap(({ region, d }) => d.map((p, j) => <Path key={`r-${region}-${j}`} d={p} />))}
          <G transform={LIP}>
            {view.regions.flatMap(({ region, d }) => d.map((p, j) => <Path key={`l-${region}-${j}`} d={p} />))}
          </G>
        </G>
        <G fill={skin}>
          {view.skin.flatMap(([part, ds]) => ds.map((d, j) => <Path key={`${part}-${j}`} d={d} />))}
        </G>
      </>
    ),
    [view, outline, skin, u],
  )
  return (
    <Svg width={width} height={height} viewBox={VIEW_BOX}>
      {base}
      {children}
    </Svg>
  )
}

const RegionShape = memo(function RegionShape({
  d,
  fill,
  lip,
  outline,
  picked,
  inner,
  blinkT,
  blinkTo,
  u,
}: {
  d: readonly string[]
  fill: string
  lip: string
  outline: string
  picked: boolean
  /** The 2.5 pt white inner line: a selected muscle, or a blinking one with Reduce Motion. */
  inner: boolean
  /** Set: the fill pulses from `fill` to `blinkTo` (fill only, never opacity). */
  blinkT: SharedValue<number> | null
  blinkTo: string
  u: number
}) {
  const clipId = `clip${useId().replace(/[^a-zA-Z0-9]/g, '')}`
  return (
    <G>
      <G fill={lip} transform={LIP}>
        {d.map((p, j) => (
          <Path key={j} d={p} />
        ))}
      </G>
      <G fill={fill} stroke={outline} strokeWidth={(picked ? 5 : 1.5) * u} strokeLinejoin="round">
        {d.map((p, j) => (blinkT ? <BlinkPath key={j} d={p} t={blinkT} from={fill} to={blinkTo} /> : <Path key={j} d={p} />))}
      </G>
      {inner ? (
        <>
          <Defs>
            <ClipPath id={clipId}>
              {d.map((p, j) => (
                <Path key={j} d={p} />
              ))}
            </ClipPath>
          </Defs>
          {/* Clipped to the shape, so half of the 5 pt stroke shows: a 2.5 pt white inner line. */}
          <G clipPath={`url(#${clipId})`} fill="none" stroke={palette.white} strokeWidth={5 * u} strokeLinejoin="round">
            {d.map((p, j) => (
              <Path key={j} d={p} />
            ))}
          </G>
        </>
      ) : null}
    </G>
  )
})

/** One piece of a blinking muscle: only its fill animates, on the UI thread. */
function BlinkPath({ d, t, from, to }: { d: string; t: SharedValue<number>; from: string; to: string }) {
  const props = useAnimatedProps(() => ({ fill: interpolateColor(t.value, [0, 1], [from, to]) as string }))
  return <AnimatedPath d={d} animatedProps={props} />
}

/**
 * A region rising to `fill` from its bottom edge, drawn over its shape: a rect clipped to the shape grows upward
 * between `start` and `start + ms` on the clock `t`. The lip gets the same rect in the lip's own (shifted) space.
 */
const RiseFill = memo(function RiseFill({
  d,
  fill,
  lip,
  outline,
  u,
  t,
  start,
  ms,
  top,
  bottom,
}: {
  d: readonly string[]
  fill: string
  lip: string
  outline: string
  u: number
  t: SharedValue<number>
  start: number
  ms: number
  /** viewBox units */
  top: number
  bottom: number
}) {
  const clipId = `rise${useId().replace(/[^a-zA-Z0-9]/g, '')}`
  const rect = () => {
    'worklet'
    const p = Easing.out(Easing.cubic)(Math.min(1, Math.max(0, (t.value - start) / ms)))
    const y = bottom - p * (bottom - top)
    return { y, height: bottom - y }
  }
  const lipProps = useAnimatedProps(rect)
  const fillProps = useAnimatedProps(rect)
  return (
    <G>
      <Defs>
        <ClipPath id={clipId}>
          {d.map((p, j) => (
            <Path key={j} d={p} />
          ))}
        </ClipPath>
      </Defs>
      <G transform={LIP}>
        <G clipPath={`url(#${clipId})`}>
          <AnimatedRect x={VX} width={VW} fill={lip} animatedProps={lipProps} />
        </G>
      </G>
      <G clipPath={`url(#${clipId})`}>
        <AnimatedRect x={VX} width={VW} fill={fill} animatedProps={fillProps} />
      </G>
      <G fill="none" stroke={outline} strokeWidth={1.5 * u} strokeLinejoin="round">
        {d.map((p, j) => (
          <Path key={j} d={p} />
        ))}
      </G>
    </G>
  )
})
