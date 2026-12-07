import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'
import { AccessibilityInfo, useColorScheme } from 'react-native'
import { useSystemColors } from './system'
import { brandDark, brandLight, palette } from './tokens'
import type { Theme } from './types'

export type { Theme } from './types'

const fallback: Theme = {
  ...brandLight,
  bg: brandLight.canvas,
  bgElevated: brandLight.card,
  bgSunken: brandLight.track,
  border: brandLight.track,
  text: brandLight.ink,
  textMuted: brandLight.inkMuted,
  textFaint: brandLight.inkMuted,
  tint: brandLight.goal,
  onTint: palette.white,
  tintContainer: brandLight.track,
  onTintContainer: brandLight.goal,
  isDark: false,
  ring: brandLight.ink,
  ringTrack: brandLight.track,
  glassBg: 'rgba(255,255,255,0.72)',
  glassBorder: 'rgba(0,0,0,0.06)',
  glassBlur: 25,
  glassTint: 'light',
}

const ThemeContext = createContext<Theme>(fallback)
const MotionContext = createContext<number>(1)

/** Every duration in the app is multiplied by this. 0 disables motion entirely. */
export const useMotionScale = () => useContext(MotionContext)
export const useTheme = () => useContext(ThemeContext)

export function ThemeProvider({ children }: { children: ReactNode }) {
  const scheme = useColorScheme()
  const isDark = scheme === 'dark'
  const system = useSystemColors(isDark)
  const [reduceMotion, setReduceMotion] = useState(false)

  useEffect(() => {
    let alive = true
    void AccessibilityInfo.isReduceMotionEnabled().then((v) => {
      if (alive) setReduceMotion(v)
    })
    const sub = AccessibilityInfo.addEventListener('reduceMotionChanged', setReduceMotion)
    return () => {
      alive = false
      sub.remove()
    }
  }, [])

  const theme = useMemo<Theme>(() => {
    const brand = isDark ? brandDark : brandLight
    return {
      ...brand,
      ...system,
      isDark,
      ring: brand.ink,
      ringTrack: brand.track,
      glassBg: isDark ? 'rgba(28,28,30,0.62)' : 'rgba(255,255,255,0.72)',
      glassBorder: isDark ? 'rgba(255,255,255,0.12)' : 'rgba(0,0,0,0.06)',
      glassBlur: isDark ? 40 : 25,
      glassTint: isDark ? 'dark' : 'light',
    }
  }, [isDark, system])

  return (
    <ThemeContext.Provider value={theme}>
      <MotionContext.Provider value={reduceMotion ? 0 : 1}>{children}</MotionContext.Provider>
    </ThemeContext.Provider>
  )
}
