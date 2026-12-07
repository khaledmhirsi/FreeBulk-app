import { useSyncExternalStore } from 'react'
import { AccessibilityInfo, Platform, Pressable, StyleSheet, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { useTheme } from '../theme/ThemeProvider'
import { MIN_TAP_TARGET } from '../theme/tokens'
import { Text } from './Text'

/**
 * Undo instead of "Are you sure?".
 *
 * `showUndo(message, undo)` from anywhere; whichever screen is on top and
 * renders `<UndoBar />` shows it for a few seconds. One message at a time: a
 * newer one replaces the older one, as a system snackbar does. Without `undo`
 * it is a plain message, which is how a failed one-tap log gets reported.
 *
 * iOS: an inline bar above the tab bar / home indicator. Android: a Material
 * snackbar on the inverse surface, anchored above the FAB. Same component, different surface.
 */

const IOS = Platform.OS === 'ios'
/** Android FAB footprint (56 dp + 16 dp margin), as in AddMenu.android.tsx. Not imported: that file loads Compose. */
const FAB_SIZE = 56
const FAB_MARGIN = 16
const VISIBLE_MS = 10_000
/** A screen-reader user needs time to hear the message and reach the button. */
const VISIBLE_MS_SCREEN_READER = 15_000

interface Pending {
  message: string
  undo?: () => void | Promise<void>
}

let current: Pending | null = null
let timer: ReturnType<typeof setTimeout> | undefined
const listeners = new Set<() => void>()

function set(next: Pending | null): void {
  clearTimeout(timer)
  current = next
  for (const l of listeners) l()
}

function subscribe(cb: () => void): () => void {
  listeners.add(cb)
  return () => {
    listeners.delete(cb)
  }
}

export function showUndo(message: string, undo?: () => void | Promise<void>): void {
  set(undo ? { message, undo } : { message })
  AccessibilityInfo.announceForAccessibility(undo ? `${message}. Undo available.` : message)
  const shown = current
  void AccessibilityInfo.isScreenReaderEnabled()
    .catch(() => false)
    .then((screenReader) => {
      if (current !== shown) return
      timer = setTimeout(() => set(null), screenReader ? VISIBLE_MS_SCREEN_READER : VISIBLE_MS)
    })
}

/** Hide the bar now: a toast does not follow you to another page. */
export const clearUndo = (): void => set(null)

/** What the bar is showing now, if anything. */
export const pendingUndo = (): Pending | null => current

export function runUndo(pending: Pending): void {
  const undo = pending.undo
  // One shot: a second tap before the bar has gone must not restore the same thing twice.
  if (!undo || current !== pending) return
  set(null)
  void Promise.resolve()
    .then(undo)
    .then(
      () => AccessibilityInfo.announceForAccessibility('Undone'),
      // The undo itself failed: say so and keep the way back open.
      () => showUndo('Couldn’t undo that. Try again.', undo),
    )
}

export function UndoBar({
  aboveTabBar = false,
  bottomOffset = 0,
}: {
  /** On a tab's root screen: stay clear of the tab bar (iOS) and the Log button (Android). */
  aboveTabBar?: boolean
  /** Extra height to clear, such as a screen's floating action dock. */
  bottomOffset?: number
}) {
  const theme = useTheme()
  const insets = useSafeAreaInsets()
  const pending = useSyncExternalStore(subscribe, pendingUndo)
  if (!pending) return null

  // shortcut: 83 pt is the standard iOS tab bar footprint, used as a floor in case the safe area
  // does not report it; measure the real bar if iOS changes it.
  // Android: sit above the FAB's top edge (inset + margin + 56 dp FAB) so the two never overlap.
  const clearance = (aboveTabBar ? (IOS ? Math.max(insets.bottom, 83) : insets.bottom + FAB_MARGIN + FAB_SIZE) : insets.bottom) + bottomOffset
  // Android: Material snackbar on the inverse surface (dark on light theme, light on dark).
  const fg = IOS ? theme.text : theme.bg

  return (
    <View pointerEvents="box-none" style={[styles.wrap, { bottom: clearance + 12 }]}>
      <View
        accessibilityRole="alert"
        style={[
          styles.bar,
          IOS
            ? { backgroundColor: theme.bgElevated, borderColor: theme.border, borderWidth: StyleSheet.hairlineWidth }
            : { backgroundColor: theme.text, elevation: 6 },
        ]}
      >
        <Text variant="subheadline" color={fg} style={styles.message}>
          {pending.message}
        </Text>
        {pending.undo ? (
          <Pressable
            onPress={() => runUndo(pending)}
            accessibilityRole="button"
            accessibilityLabel="Undo"
            hitSlop={8}
            android_ripple={{ color: theme.border as string, borderless: true }}
            style={({ pressed }) => [styles.action, IOS && pressed ? { opacity: 0.4 } : null]}
          >
            <Text variant="subheadline" weight="700" color={IOS ? theme.tint : theme.tintContainer}>
              Undo
            </Text>
          </Pressable>
        ) : null}
      </View>
    </View>
  )
}

const styles = StyleSheet.create({
  wrap: { position: 'absolute', left: 16, right: 16, alignItems: 'center', zIndex: 2, elevation: 7 },
  bar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    alignSelf: 'stretch',
    maxWidth: IOS ? 520 : undefined,
    minHeight: MIN_TAP_TARGET + 4,
    paddingLeft: 16,
    paddingRight: 8,
    paddingVertical: 6,
    borderRadius: IOS ? 18 : 8,
    borderCurve: 'continuous',
  },
  message: { flex: 1 },
  action: { minHeight: MIN_TAP_TARGET, minWidth: MIN_TAP_TARGET, paddingHorizontal: 8, alignItems: 'center', justifyContent: 'center' },
})
