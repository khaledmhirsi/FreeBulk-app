import * as Haptics from 'expo-haptics'
import { useMemo, useRef, useState } from 'react'
import { PanResponder, Platform, StyleSheet, View, type LayoutChangeEvent } from 'react-native'
import Svg, { Circle, G, Line, Path, Text as SvgText } from 'react-native-svg'
import { useTheme } from '../theme/ThemeProvider'
import { Text } from './Text'

export interface TrendDatum {
  /** Day number (days since epoch, UTC midnight), the x axis. */
  day: number
  /** A real measurement on that day, if any (drawn as a dot). */
  value: number | null
  /** The smoothed trend (drawn as a line). */
  trend: number
}

/**
 * A recommended corridor drawn behind the line: it starts at `value` on
 * `fromDay` and opens at the two per-day rates up to the last day shown.
 */
export interface TrendBand {
  fromDay: number
  value: number
  lowPerDay: number
  highPerDay: number
  /** Spoken after the chart summary, e.g. "Recommended range: +0.2 to +0.4 kg per week." */
  label: string
}

/**
 * A Health-style trend chart.
 *
 * Header readout reads AVERAGE + value + date range; touching the plot selects
 * the nearest day (with a selection tick) and the header switches to that day.
 * A dashed rule marks the average. Y labels sit on the right edge like Health.
 *
 * Custom SVG because the Swift Charts wrapper in @expo/ui has no selection, no
 * y-domain control and one mark type per chart (see docs/coordination/UI-PLAN.md).
 */
export function TrendChart({
  data,
  color,
  unit,
  format,
  height = 210,
  xLabel,
  band,
}: {
  data: ReadonlyArray<TrendDatum>
  color: string
  unit: string
  format: (v: number) => string
  height?: number
  /** Axis label for a day number; return '' to skip that tick. */
  xLabel: (day: number, index: number, all: ReadonlyArray<TrendDatum>) => string
  band?: TrendBand
}) {
  const theme = useTheme()
  const [width, setWidth] = useState(0)
  const [selected, setSelected] = useState<number | null>(null)
  const lastHaptic = useRef<number | null>(null)

  const padRight = 40
  const padTop = 12
  const padBottom = 24
  const plotW = Math.max(1, width - padRight)
  const plotH = height - padTop - padBottom

  const bandDays = band ? Math.max(0, (data[data.length - 1]?.day ?? band.fromDay) - band.fromDay) : 0
  const bandEnds = band && bandDays > 0 ? [band.value + band.lowPerDay * bandDays, band.value + band.highPerDay * bandDays] : null

  const stats = useMemo(() => {
    const measured = data.filter((d) => d.value != null).map((d) => d.value as number)
    // The corridor's far edge is part of the y range, so it is never clipped.
    const all = [...data.flatMap((d) => [d.trend, ...(d.value != null ? [d.value] : [])]), ...(bandEnds ?? [])]
    const avg = measured.length ? measured.reduce((a, b) => a + b, 0) / measured.length : null
    let min = all.length ? Math.min(...all) : 0
    let max = all.length ? Math.max(...all) : 1
    if (max - min < 1) {
      min -= 0.5
      max += 0.5
    }
    const pad = (max - min) * 0.15
    return { avg, min: min - pad, max: max + pad, measured: measured.length }
  }, [data, bandEnds?.[0], bandEnds?.[1]])

  const firstDay = data[0]?.day ?? 0
  const lastDay = data[data.length - 1]?.day ?? 1
  const span = Math.max(1, lastDay - firstDay)
  const x = (day: number) => (data.length <= 1 ? plotW / 2 : ((day - firstDay) / span) * (plotW - 8) + 4)
  const y = (v: number) => padTop + (1 - (v - stats.min) / (stats.max - stats.min)) * plotH

  const path = data.map((d, i) => `${i === 0 ? 'M' : 'L'} ${x(d.day).toFixed(1)} ${y(d.trend).toFixed(1)}`).join(' ')
  const ticks = [stats.max - (stats.max - stats.min) * 0.15, (stats.max + stats.min) / 2, stats.min + (stats.max - stats.min) * 0.15]

  const pick = (px: number) => {
    if (!data.length) return
    let best = 0
    let bestDist = Infinity
    data.forEach((d, i) => {
      const dist = Math.abs(x(d.day) - px)
      if (dist < bestDist) {
        bestDist = dist
        best = i
      }
    })
    if (lastHaptic.current !== best) {
      lastHaptic.current = best
      void Haptics.selectionAsync()
    }
    setSelected(best)
  }

  const responder = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => true,
        onMoveShouldSetPanResponder: (_e, g) => Math.abs(g.dx) > Math.abs(g.dy),
        onPanResponderTerminationRequest: () => false,
        onPanResponderGrant: (e) => pick(e.nativeEvent.locationX),
        onPanResponderMove: (e) => pick(e.nativeEvent.locationX),
        onPanResponderRelease: () => {
          lastHaptic.current = null
          setTimeout(() => setSelected(null), 1600)
        },
        onPanResponderTerminate: () => setSelected(null),
      }),
    [data, width],
  )

  const sel = selected != null ? data[selected] : undefined
  const dateText = (day: number) =>
    new Date(day * 86_400_000).toLocaleDateString([], { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' })

  const header = sel
    ? {
        label: sel.value != null ? 'WEIGH-IN' : 'TREND',
        value: format(sel.value ?? sel.trend),
        sub: sel.value != null ? `${dateText(sel.day)} · trend ${format(sel.trend)} ${unit}` : dateText(sel.day),
      }
    : {
        label: 'AVERAGE',
        value: stats.avg != null ? format(stats.avg) : '–',
        sub: data.length ? `${dateText(firstDay)} – ${dateText(lastDay)}` : 'No weigh-ins in this range',
      }

  const summary =
    stats.avg != null
      ? `Average ${format(stats.avg)} ${unit} from ${stats.measured} weigh-ins between ${dateText(firstDay)} and ${dateText(lastDay)}.`
      : 'No weigh-ins in this range.'
  const spoken = band && bandEnds ? `${summary} ${band.label}` : summary

  return (
    <View>
      <View style={styles.readout} accessibilityLiveRegion="polite">
        <Text variant="caption1" weight="600" tone="secondary">
          {header.label}
        </Text>
        <View style={styles.readoutValue}>
          <Text rounded tabular weight={Platform.OS === 'ios' ? '700' : '500'} style={{ fontSize: 34, lineHeight: 40 }} maxFontSizeMultiplier={1.5}>
            {header.value}
          </Text>
          <Text variant="headline" tone="secondary" rounded style={{ marginLeft: 4 }}>
            {unit}
          </Text>
        </View>
        <Text variant="footnote" tone="secondary">
          {header.sub}
        </Text>
      </View>

      <View
        style={{ height, marginTop: 8 }}
        onLayout={(e: LayoutChangeEvent) => setWidth(e.nativeEvent.layout.width)}
        accessible
        accessibilityRole="image"
        accessibilityLabel={spoken}
        {...responder.panHandlers}
      >
        {width > 0 ? (
          <Svg width={width} height={height}>
            {ticks.map((t, i) => (
              <G key={i}>
                <Line x1={0} x2={plotW} y1={y(t)} y2={y(t)} stroke={theme.ringTrack} strokeWidth={StyleSheet.hairlineWidth * 2} />
                <SvgText x={plotW + 6} y={y(t) + 4} fontSize={11} fill={theme.inkMuted}>
                  {format(t)}
                </SvgText>
              </G>
            ))}

            {stats.avg != null ? (
              <Line
                x1={0}
                x2={plotW}
                y1={y(stats.avg)}
                y2={y(stats.avg)}
                stroke={theme.inkMuted}
                strokeDasharray="4 4"
                strokeWidth={1}
              />
            ) : null}

            {band && bandEnds ? (
              <Path
                d={`M ${x(band.fromDay).toFixed(1)} ${y(band.value).toFixed(1)} L ${x(lastDay).toFixed(1)} ${y(bandEnds[1]!).toFixed(1)} L ${x(lastDay).toFixed(1)} ${y(bandEnds[0]!).toFixed(1)} Z`}
                fill={color}
                fillOpacity={0.14}
              />
            ) : null}

            {data.map((d, i) =>
              d.value != null ? (
                <Circle key={i} cx={x(d.day)} cy={y(d.value)} r={3} fill={color} opacity={selected == null || selected === i ? 0.55 : 0.25} />
              ) : null,
            )}
            <Path d={path} stroke={color} strokeWidth={3} fill="none" strokeLinecap="round" strokeLinejoin="round" />

            {sel ? (
              <G>
                <Line x1={x(sel.day)} x2={x(sel.day)} y1={padTop - 6} y2={padTop + plotH} stroke={theme.inkMuted} strokeWidth={1} />
                <Circle cx={x(sel.day)} cy={y(sel.value ?? sel.trend)} r={6} fill={theme.card} stroke={color} strokeWidth={3} />
              </G>
            ) : null}

            {data.map((d, i) => {
              const label = xLabel(d.day, i, data)
              const px = x(d.day)
              // Edge labels anchor inward so they are never clipped.
              const anchor = px < 24 ? 'start' : px > plotW - 24 ? 'end' : 'middle'
              return label ? (
                <SvgText key={`x${i}`} x={px} y={height - 6} fontSize={11} fill={theme.inkMuted} textAnchor={anchor}>
                  {label}
                </SvgText>
              ) : null
            })}
          </Svg>
        ) : null}
      </View>
    </View>
  )
}

const styles = StyleSheet.create({
  readout: { minHeight: 74 },
  readoutValue: { flexDirection: 'row', alignItems: 'baseline' },
})
