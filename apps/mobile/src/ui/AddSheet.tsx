import { BottomSheet, Button, HStack, Host, Label, Picker, ScrollView, Spacer, Text, VStack } from '@expo/ui/swift-ui'
import {
  accessibilityLabel as a11yLabel,
  contentShape,
  font,
  foregroundStyle,
  frame,
  padding,
  pickerStyle,
  presentationDragIndicator,
  shapes,
  tag,
} from '@expo/ui/swift-ui/modifiers'
import { router } from 'expo-router'
import { useRef } from 'react'
import { StyleSheet } from 'react-native'
import { isMealSlot, type MealSlot } from '../data/date-utils'
import { logNow } from '../data/log-day'
import { setLogSlot } from '../data/log-slot'
import { slotOverride, slotTitle, SLOTS } from '../features/core/meal-slots-core'
import { useAddGlass } from '../features/home/water'
import { useLogDayLabel } from '../hooks/useLogDayLabel'
import { useTheme } from '../theme/ThemeProvider'
import { MIN_TAP_TARGET } from '../theme/tokens'
import { ADD_ACTIONS, choosesMeal } from './addActions'
import { useMealChoice } from './add-sheet-control'
import { symbolFor } from './Icon'
import { useLargeText } from './useLargeText'

export interface AddSheetProps {
  open: boolean
  /** The meal chosen when the sheet opens. */
  slot: MealSlot
  onClose: () => void
}

type AddAction = (typeof ADD_ACTIONS)[number]

/**
 * The "+" sheet: which meal on top, then every way to log. The meal chosen here is the next
 * meal log's slot (log-slot.ts); closing without an action drops it.
 * iOS: a SwiftUI sheet sized to its content.
 */
export function AddSheet({ open, slot, onClose }: AddSheetProps) {
  const theme = useTheme()
  const large = useLargeText()
  const logDay = useLogDayLabel()
  const glass = useAddGlass()
  const [chosen, choose] = useMealChoice(open, slot)
  // UIKit can drop a modal pushed while the sheet is still going: the tapped action waits for onDismiss.
  const pending = useRef<AddAction | null>(null)

  // Set again at the moment of the action, after the sheet has closed; nothing gives the tab focus back before the push.
  const run = (a: AddAction) => {
    setLogSlot(choosesMeal(a) ? slotOverride(chosen, logNow()) : null)
    if (a.href) router.push(a.href)
    else glass()
  }

  const content = (
    <VStack alignment="leading" spacing={0} modifiers={[padding({ top: 24, bottom: 8, horizontal: 16 }), presentationDragIndicator('visible')]}>
      {/* Water, workouts and weight still go to today; Sleep names the night it sets on its own screen. So the line names food only. */}
      {logDay ? <Text modifiers={[font({ textStyle: 'footnote' }), foregroundStyle('secondary'), padding({ bottom: 8 })]}>{`Food goes to ${logDay}`}</Text> : null}
      <Picker<string>
        selection={chosen}
        onSelectionChange={(v) => isMealSlot(v) && v !== chosen && choose(v)}
        modifiers={[pickerStyle('segmented'), a11yLabel('Meal'), padding({ bottom: 8 })]}
      >
        {SLOTS.map((s) => (
          <Text key={s} modifiers={[tag(s)]}>
            {slotTitle(s)}
          </Text>
        ))}
      </Picker>
      {ADD_ACTIONS.map((a) => (
        <Button
          key={a.key}
          onPress={() => {
            pending.current = a
            onClose()
          }}
        >
          <HStack modifiers={[frame({ minHeight: MIN_TAP_TARGET }), contentShape(shapes.rectangle())]}>
            <Label title={a.label} systemImage={symbolFor(a.icon).ios} />
            <Spacer />
          </HStack>
        </Button>
      ))}
    </VStack>
  )

  return (
    <Host style={styles.host} pointerEvents="none" colorScheme={theme.isDark ? 'dark' : 'light'}>
      <BottomSheet
        isPresented={open}
        // Large text can outgrow the screen: then a full-height sheet that scrolls.
        fitToContents={!large}
        onIsPresentedChange={(p) => {
          if (p) return
          if (!pending.current) setLogSlot(null)
          onClose()
        }}
        onDismiss={() => {
          const a = pending.current
          pending.current = null
          if (a) run(a)
        }}
      >
        {large ? <ScrollView>{content}</ScrollView> : content}
      </BottomSheet>
    </Host>
  )
}

const styles = StyleSheet.create({
  host: { position: 'absolute' },
})
