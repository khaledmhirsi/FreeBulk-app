import { BlurView } from 'expo-blur'
import { GlassView, isLiquidGlassAvailable } from 'expo-glass-effect'
import type { ReactNode } from 'react'
import { Platform, StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native'
import { cameraChrome } from '../theme/tokens'

const LIQUID = Platform.OS === 'ios' && isLiquidGlassAvailable()

/**
 * Glass for controls that float over content (the camera chrome).
 *
 * iOS 26: a real Liquid Glass `GlassView`, interactive so it responds to touch
 * the way system controls do. Older iOS: a dark material blur. Android: a
 * translucent scrim, which is what Material uses over imagery.
 */
export function GlassSurface({
  children,
  style,
  interactive = true,
  tint,
}: {
  children?: ReactNode
  style?: StyleProp<ViewStyle>
  interactive?: boolean
  /** Fill the glass with a colour (a selected state). */
  tint?: string
}) {
  if (LIQUID) {
    return (
      <GlassView
        glassEffectStyle="regular"
        colorScheme="dark"
        isInteractive={interactive}
        {...(tint ? { tintColor: tint } : {})}
        style={[styles.clip, style]}
      >
        {children}
      </GlassView>
    )
  }
  if (Platform.OS === 'ios') {
    return (
      <View style={[styles.clip, style]}>
        <BlurView intensity={40} tint="dark" style={StyleSheet.absoluteFill} />
        {tint ? <View style={[StyleSheet.absoluteFill, { backgroundColor: tint }]} /> : null}
        {children}
      </View>
    )
  }
  return <View style={[styles.clip, { backgroundColor: tint ?? cameraChrome.scrim }, style]}>{children}</View>
}

const styles = StyleSheet.create({
  clip: { overflow: 'hidden' },
})
