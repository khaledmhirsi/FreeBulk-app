import { Host, ModalBottomSheet, RNHostView } from '@expo/ui/jetpack-compose'
import { useEffect, useRef } from 'react'
import { StyleSheet, useWindowDimensions, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { useTheme } from '../../theme/ThemeProvider'
import { sheetHeight } from './map-card-core'
import type { MapSheetProps } from './MapSheet'

/** Material 3's drag handle: 4 dp with 22 dp above and below. */
const HANDLE = 48

/**
 * The Muscle Map card's native sheet, at most 48% of the screen. Android: a Material 3 modal sheet
 * sized by its RN content (the sheet adds the handle and the navigation bar inset).
 * `clear` drops the scrim; the sheet is still modal, so a tap on the page closes it.
 */
export function MapSheet({ open, onClose, clear = false, onDismissed, children }: MapSheetProps) {
  const theme = useTheme()
  const { height } = useWindowDimensions()
  const { bottom } = useSafeAreaInsets()
  // The sheet unmounts on close, so it is gone at once: another screen can be pushed straight away.
  const wasOpen = useRef(open)
  useEffect(() => {
    if (wasOpen.current && !open) onDismissed?.()
    wasOpen.current = open
  }, [open, onDismissed])
  if (!open) return null
  return (
    <Host style={StyleSheet.absoluteFill} pointerEvents="box-none">
      <ModalBottomSheet
        onDismissRequest={onClose}
        skipPartiallyExpanded
        showDragHandle
        containerColor={theme.bgElevated}
        {...(clear ? { scrimColor: 'transparent' } : {})}
      >
        <RNHostView matchContents>
          <View style={[styles.content, { height: sheetHeight(height) - HANDLE - bottom }]}>{children}</View>
        </RNHostView>
      </ModalBottomSheet>
    </Host>
  )
}

const styles = StyleSheet.create({
  content: { paddingHorizontal: 16 },
})
