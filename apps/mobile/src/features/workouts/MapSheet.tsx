import { BottomSheet, Group, Host, RNHostView } from '@expo/ui/swift-ui'
import {
  presentationBackground,
  presentationBackgroundInteraction,
  presentationDetents,
  presentationDragIndicator,
} from '@expo/ui/swift-ui/modifiers'
import type { ReactElement } from 'react'
import { StyleSheet, useWindowDimensions, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { useTheme } from '../../theme/ThemeProvider'
import { sheetHeight } from './map-card-core'

export interface MapSheetProps {
  open: boolean
  onClose: () => void
  /** No dimming, and the page behind stays live: the isolated muscle stays readable and tappable above it. */
  clear?: boolean
  /** After the sheet has fully closed: the moment another modal can be presented. */
  onDismissed?: () => void
  children: ReactElement
}

/** The Muscle Map card's native sheet, at most 48% of the screen. iOS: SwiftUI, with RN content. */
export function MapSheet({ open, onClose, clear = false, onDismissed, children }: MapSheetProps) {
  const theme = useTheme()
  const { height } = useWindowDimensions()
  const { bottom } = useSafeAreaInsets()
  // Without the home-indicator inset, so the whole sheet stays within 48% wherever SwiftUI counts it.
  const detent = { height: sheetHeight(height) - bottom }
  return (
    <Host style={styles.host} pointerEvents="none">
      <BottomSheet isPresented={open} onIsPresentedChange={(p) => (p ? undefined : onClose())} {...(onDismissed ? { onDismiss: onDismissed } : {})}>
        <Group
          modifiers={[
            presentationDetents([detent]),
            presentationDragIndicator('visible'),
            presentationBackground(theme.bgElevated),
            // Always present, so switching the content between the muscle and the info keeps one modifier list.
            presentationBackgroundInteraction(clear ? { type: 'enabledUpThrough', detent } : 'automatic'),
          ]}
        >
          <RNHostView>
            <View style={styles.content}>{children}</View>
          </RNHostView>
        </Group>
      </BottomSheet>
    </Host>
  )
}

const styles = StyleSheet.create({
  host: { position: 'absolute' },
  content: { flex: 1, paddingTop: 20, paddingHorizontal: 16 },
})
