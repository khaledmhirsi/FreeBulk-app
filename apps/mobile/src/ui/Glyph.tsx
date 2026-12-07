import type { ColorValue } from 'react-native'
import Svg, { Circle, G, Path } from 'react-native-svg'

/**
 * Brand glyphs that have no SF Symbol or Material Symbol equivalent: the macro
 * and micronutrient marks, the onboarding sex options and the workout-frequency
 * dots. Stroke-based on a 24×24 grid so they sit next to system symbols at the
 * same optical weight.
 */
export type GlyphName =
  | 'protein'
  | 'carbs'
  | 'fat'
  | 'fiber'
  | 'sugar'
  | 'sodium'
  | 'male'
  | 'female'
  | 'nonbinary'
  | 'dot1'
  | 'dot3'
  | 'dot6'

export const GLYPH_NAMES: ReadonlySet<string> = new Set<GlyphName>([
  'protein',
  'carbs',
  'fat',
  'fiber',
  'sugar',
  'sodium',
  'male',
  'female',
  'nonbinary',
  'dot1',
  'dot3',
  'dot6',
])

export function Glyph({
  name,
  size = 24,
  color,
  weight = 1.9,
}: {
  name: GlyphName
  size?: number
  color: ColorValue
  weight?: number
}) {
  const s = {
    stroke: color,
    strokeWidth: weight,
    strokeLinecap: 'round' as const,
    strokeLinejoin: 'round' as const,
    fill: 'none',
  }
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" accessible={false}>
      {draw(name, s, color)}
    </Svg>
  )
}

function draw(
  name: GlyphName,
  s: {
    stroke: ColorValue
    strokeWidth: number
    strokeLinecap: 'round'
    strokeLinejoin: 'round'
    fill: string
  },
  c: ColorValue,
) {
  switch (name) {
    case 'protein':
      // A drumstick: meat mass plus the bone.
      return (
        <G>
          <Path {...s} d="M15.6 4.2a4.6 4.6 0 0 1 1.3 7.1l-5.5 5.5-3.9-3.9 5.5-5.5a4.6 4.6 0 0 1 2.6-3.2Z" />
          <Path {...s} d="m7.5 12.9-2.1 2.1a2 2 0 1 0 1.3 3.3 2 2 0 1 0 3.3 1.3l2.1-2.1" />
        </G>
      )
    case 'carbs':
      // A wheat sheaf.
      return (
        <G>
          <Path {...s} d="M12 21V9" />
          <Path {...s} d="M12 9c0-2 1.3-3.6 3-4 .3 1.9-.8 3.6-3 4Z" />
          <Path {...s} d="M12 9c0-2-1.3-3.6-3-4-.3 1.9.8 3.6 3 4Z" />
          <Path {...s} d="M12 14c0-2 1.3-3.6 3-4 .3 1.9-.8 3.6-3 4Z" />
          <Path {...s} d="M12 14c0-2-1.3-3.6-3-4-.3 1.9.8 3.6 3 4Z" />
        </G>
      )
    case 'fat':
      // A droplet.
      return <Path {...s} d="M12 3.5c3 3.6 5.5 6.3 5.5 9.3a5.5 5.5 0 0 1-11 0c0-3 2.5-5.7 5.5-9.3Z" />
    case 'fiber':
      return (
        <G>
          <Path {...s} d="M12 21c0-5 2.5-8.5 7-10-.5 5.5-3 9-7 10Z" />
          <Path {...s} d="M12 21c0-4-2-7-6-8.5.4 4.5 2.4 7.5 6 8.5Z" />
          <Path {...s} d="M12 21v-6" />
        </G>
      )
    case 'sugar':
      // A sugar cube in isometric.
      return (
        <G>
          <Path {...s} d="M12 3 4 7v10l8 4 8-4V7l-8-4Z" />
          <Path {...s} d="m4 7 8 4 8-4M12 11v10" />
        </G>
      )
    case 'sodium':
      // A salt shaker.
      return (
        <G>
          <Path {...s} d="M8 21V10a4 4 0 0 1 8 0v11H8Z" />
          <Path {...s} d="M8 14h8" />
          <Circle cx="11" cy="6" r=".7" fill={c} stroke="none" />
          <Circle cx="13.5" cy="4.5" r=".7" fill={c} stroke="none" />
          <Circle cx="13" cy="7.5" r=".7" fill={c} stroke="none" />
        </G>
      )
    case 'male':
      return (
        <G>
          <Circle {...s} cx="10" cy="14" r="5.2" />
          <Path {...s} d="M14.8 9.2 20 4M15 4h5v5" />
        </G>
      )
    case 'female':
      return (
        <G>
          <Circle {...s} cx="12" cy="9" r="5.2" />
          <Path {...s} d="M12 14.2V21M9 18.2h6" />
        </G>
      )
    case 'nonbinary':
      return (
        <G>
          <Circle {...s} cx="12" cy="14" r="5.2" />
          <Path {...s} d="M12 8.8V3M9.4 5l5.2 2.6M14.6 5 9.4 7.6" />
        </G>
      )
    case 'dot1':
      return <Circle cx="12" cy="12" r="2.6" fill={c} stroke="none" />
    case 'dot3':
      return (
        <G fill={c} stroke="none">
          <Circle cx="12" cy="7.5" r="2.1" />
          <Circle cx="7.5" cy="15.5" r="2.1" />
          <Circle cx="16.5" cy="15.5" r="2.1" />
        </G>
      )
    case 'dot6':
      return (
        <G fill={c} stroke="none">
          <Circle cx="8.5" cy="6.5" r="1.8" />
          <Circle cx="15.5" cy="6.5" r="1.8" />
          <Circle cx="8.5" cy="12" r="1.8" />
          <Circle cx="15.5" cy="12" r="1.8" />
          <Circle cx="8.5" cy="17.5" r="1.8" />
          <Circle cx="15.5" cy="17.5" r="1.8" />
        </G>
      )
  }
}
