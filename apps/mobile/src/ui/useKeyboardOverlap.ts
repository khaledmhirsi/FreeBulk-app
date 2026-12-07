import { useEffect, useState, type RefObject } from 'react'
import { Keyboard, Platform, type KeyboardEvent, type View } from 'react-native'

/**
 * How much of this screen the keyboard covers, so a docked button can sit on top of
 * it. `floor` is a view pinned to the screen's bottom edge, measured in window
 * coordinates: a page sheet does not start at the top of the screen, and on
 * Android the window may already have resized itself.
 */
export function useKeyboardOverlap(floor: RefObject<View | null>): number {
  const [overlap, setOverlap] = useState(0)
  useEffect(() => {
    const onFrame = (e: KeyboardEvent) => {
      floor.current?.measureInWindow((_x, y) => {
        Keyboard.scheduleLayoutAnimation(e)
        setOverlap(Math.max(0, y + 1 - e.endCoordinates.screenY))
      })
    }
    const subs =
      Platform.OS === 'ios'
        ? [Keyboard.addListener('keyboardWillChangeFrame', onFrame)]
        : [Keyboard.addListener('keyboardDidShow', onFrame), Keyboard.addListener('keyboardDidHide', () => setOverlap(0))]
    return () => subs.forEach((s) => s.remove())
  }, [floor])
  // shortcut: inside the iOS sheet the measured floor came out about 25 pt short of the keyboard's top
  // (seen on the simulator: the Estimate button sat partly behind the keyboard). A fixed cushion keeps the
  // button clear; replace with a keyboard-avoiding layout if the sheet presentation changes.
  return overlap > 0 ? overlap + 32 : 0
}
