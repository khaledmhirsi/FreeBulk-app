import { useState } from 'react'
import { AccessibilityInfo, Pressable } from 'react-native'
import { useTheme } from '../../theme/ThemeProvider'
import { MIN_TAP_TARGET } from '../../theme/tokens'
import { Icon } from '../../ui/Icon'
import { togglePinnedFastMeal } from './coach'
import type { MealOption } from './options-core'

/**
 * One tap pins a library meal: it then leads the Fast Meals screen and ranks
 * ahead of the rest of the library in suggestions. `useCoach` reloads on the
 * change, so the caller holds no state.
 */
export function PinButton({ meal }: { meal: MealOption }) {
  const theme = useTheme()
  const [busy, setBusy] = useState(false)
  const pinned = !!meal.pinned

  const toggle = () => {
    if (busy) return
    setBusy(true)
    void togglePinnedFastMeal(meal.fast!.id)
      .then(
        (now) => AccessibilityInfo.announceForAccessibility(now ? `Pinned ${meal.name}` : `Unpinned ${meal.name}`),
        () => AccessibilityInfo.announceForAccessibility(`Couldn’t change the pin for ${meal.name}`),
      )
      .finally(() => setBusy(false))
  }

  return (
    <Pressable
      onPress={toggle}
      disabled={busy}
      hitSlop={8}
      accessibilityRole="button"
      accessibilityLabel={pinned ? `Unpin ${meal.name}` : `Pin ${meal.name}`}
      accessibilityState={{ selected: pinned, busy }}
      android_ripple={{ color: theme.border as string, borderless: true }}
      style={({ pressed }) => ({
        minWidth: MIN_TAP_TARGET,
        minHeight: MIN_TAP_TARGET,
        alignItems: 'center',
        justifyContent: 'center',
        opacity: pressed ? 0.4 : 1,
      })}
    >
      <Icon name="pin" size={20} color={pinned ? theme.tint : theme.textFaint} scaleWithText />
    </Pressable>
  )
}
