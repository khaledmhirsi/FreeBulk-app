import {
  Column,
  Host,
  IconButton,
  ListItem,
  ModalBottomSheet,
  Row,
  SegmentedButton,
  SingleChoiceSegmentedButtonRow,
  Spacer,
  Text as ComposeText,
} from '@expo/ui/jetpack-compose'
import { clickable, fillMaxWidth, padding, semantics, verticalScroll, weight } from '@expo/ui/jetpack-compose/modifiers'
import { router } from 'expo-router'
import { StyleSheet } from 'react-native'
import { logNow } from '../data/log-day'
import { setLogSlot } from '../data/log-slot'
import { slotOverride, slotTitle, SLOTS } from '../features/core/meal-slots-core'
import { useAddGlass } from '../features/home/water'
import { useLogDayLabel } from '../hooks/useLogDayLabel'
import { areaColor } from '../theme/area'
import { useTheme } from '../theme/ThemeProvider'
import { ADD_ACTIONS, choosesMeal } from './addActions'
import { useMealChoice } from './add-sheet-control'
import type { AddSheetProps } from './AddSheet'
import { ComposeIcon } from './ComposeIcon.android'

type AddAction = (typeof ADD_ACTIONS)[number]

/**
 * The "+" sheet: which meal on top, then every way to log. The meal chosen here is the next
 * meal log's slot (log-slot.ts); closing without an action drops it.
 * Android: a Material 3 modal sheet with a close button.
 */
export function AddSheet({ open, slot, onClose }: AddSheetProps) {
  const theme = useTheme()
  const logDay = useLogDayLabel()
  const glass = useAddGlass()
  const [chosen, choose] = useMealChoice(open, slot)

  const dismiss = () => {
    setLogSlot(null)
    onClose()
  }

  // The sheet unmounts at once, so the push is safe straight away; set again at the moment of the action.
  const run = (a: AddAction) => {
    onClose()
    setLogSlot(choosesMeal(a) ? slotOverride(chosen, logNow()) : null)
    if (a.href) router.push(a.href)
    else glass()
  }

  if (!open) return null
  return (
    <Host style={StyleSheet.absoluteFill} pointerEvents="box-none">
      <ModalBottomSheet onDismissRequest={dismiss} skipPartiallyExpanded showDragHandle>
        {/* Scrolls when large text makes it taller than the screen. */}
        <Column modifiers={[verticalScroll()]}>
          <Row verticalAlignment="center" modifiers={[fillMaxWidth(), padding(16, 0, 4, 0)]}>
            {/* Water, workouts and weight still go to today; Sleep names the night it sets on its own screen. So the line names food only. */}
            {logDay ? (
              <ComposeText color={theme.textMuted as string} modifiers={[weight(1)]}>
                {`Food goes to ${logDay}`}
              </ComposeText>
            ) : (
              <Spacer modifiers={[weight(1)]} />
            )}
            <IconButton onClick={dismiss} modifiers={[semantics({ contentDescription: 'Close' })]}>
              <ComposeIcon name="close" tint={theme.textMuted} />
            </IconButton>
          </Row>
          <SingleChoiceSegmentedButtonRow modifiers={[fillMaxWidth(), padding(16, 4, 16, 8), semantics({ contentDescription: 'Meal' })]}>
            {SLOTS.map((s) => (
              <SegmentedButton key={s} selected={s === chosen} onClick={() => s !== chosen && choose(s)}>
                <SegmentedButton.Label>
                  <ComposeText>{slotTitle(s)}</ComposeText>
                </SegmentedButton.Label>
              </SegmentedButton>
            ))}
          </SingleChoiceSegmentedButtonRow>
          {ADD_ACTIONS.map((a) => (
            <ListItem key={a.key} modifiers={[clickable(() => run(a))]} colors={{ containerColor: 'transparent' }}>
              <ListItem.LeadingContent>
                <ComposeIcon name={a.icon} tint={areaColor(theme, a.area)} />
              </ListItem.LeadingContent>
              <ListItem.HeadlineContent>
                <ComposeText>{a.label}</ComposeText>
              </ListItem.HeadlineContent>
            </ListItem>
          ))}
        </Column>
      </ModalBottomSheet>
    </Host>
  )
}
