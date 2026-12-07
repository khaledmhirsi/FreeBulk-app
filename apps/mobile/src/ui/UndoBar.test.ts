import { describe, expect, it, vi } from 'vitest'

vi.mock('react-native', () => ({
  AccessibilityInfo: { announceForAccessibility: vi.fn(), isScreenReaderEnabled: () => Promise.resolve(false) },
  Platform: { OS: 'ios' },
  Pressable: () => null,
  StyleSheet: { create: <T>(s: T) => s, hairlineWidth: 1 },
  View: () => null,
}))
vi.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ bottom: 0 }) }))
vi.mock('../theme/ThemeProvider', () => ({ useTheme: () => ({}) }))
vi.mock('./Text', () => ({ Text: () => null }))

import { clearUndo, pendingUndo, runUndo, showUndo } from './UndoBar'

describe('UndoBar', () => {
  it('runs an undo once, however many times the button is tapped', async () => {
    const undo = vi.fn()
    showUndo('Meal deleted', undo)
    const shown = pendingUndo()!
    runUndo(shown)
    // A second tap lands before the bar has re-rendered: same snapshot, nothing to restore twice.
    runUndo(shown)
    await Promise.resolve()
    expect(undo).toHaveBeenCalledTimes(1)
    expect(pendingUndo()).toBeNull()
  })

  it('offers the undo again when it fails', async () => {
    const undo = vi.fn().mockRejectedValueOnce(new Error('db')).mockResolvedValueOnce(undefined)
    showUndo('Meal deleted', undo)
    runUndo(pendingUndo()!)
    await vi.waitFor(() => expect(pendingUndo()?.message).toBe('Couldn’t undo that. Try again.'))
    runUndo(pendingUndo()!)
    await vi.waitFor(() => expect(undo).toHaveBeenCalledTimes(2))
  })

  it('clears the bar and its timer when the page is left', () => {
    showUndo('Meal deleted', vi.fn())
    clearUndo()
    expect(pendingUndo()).toBeNull()
  })
})
