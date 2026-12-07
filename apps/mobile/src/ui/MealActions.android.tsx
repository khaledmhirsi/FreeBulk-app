import { Column, Host, ListItem, ModalBottomSheet, Text as ComposeText } from '@expo/ui/jetpack-compose'
import { clickable, padding, verticalScroll } from '@expo/ui/jetpack-compose/modifiers'
import { useEffect, useState } from 'react'
import { StyleSheet } from 'react-native'
import { useTheme } from '../theme/ThemeProvider'
import { mealActionOptions, runMealAction, type MealActionOption, type MealActionsHandlers, type MealActionsTarget } from './meal-actions-core'

type Open = { meal: MealActionsTarget; on: MealActionsHandlers }
let show: ((o: Open | null) => void) | null = null

/** Android: opens the sheet MealActionsHost shows. Does nothing while no host is mounted. */
export function openMealActions(meal: MealActionsTarget, on: MealActionsHandlers): void {
  show?.({ meal, on })
}

/** Mount once on the screen whose meals can be long-pressed. */
export function MealActionsHost() {
  const theme = useTheme()
  const [open, setOpen] = useState<Open | null>(null)
  useEffect(() => {
    show = setOpen
    return () => {
      if (show === setOpen) show = null
    }
  }, [])
  if (!open) return null

  const close = () => setOpen(null)
  const pick = (o: MealActionOption) => {
    close()
    runMealAction(o, open.on)
  }
  return (
    <Host style={StyleSheet.absoluteFill} pointerEvents="box-none">
      <ModalBottomSheet onDismissRequest={close} skipPartiallyExpanded showDragHandle>
        <Column modifiers={[verticalScroll()]}>
          <ComposeText color={theme.textMuted as string} modifiers={[padding(16, 0, 16, 4)]}>
            {open.meal.name}
          </ComposeText>
          {mealActionOptions(open.meal.slot).map((o) => (
            <ListItem key={o.label} modifiers={[clickable(() => pick(o))]} colors={{ containerColor: 'transparent' }}>
              {/* No safety red: no red on Food, and red without an icon is not safety (house rule). */}
              <ListItem.HeadlineContent>
                <ComposeText>{o.label}</ComposeText>
              </ListItem.HeadlineContent>
            </ListItem>
          ))}
          <ListItem modifiers={[clickable(close)]} colors={{ containerColor: 'transparent' }}>
            <ListItem.HeadlineContent>
              <ComposeText>Cancel</ComposeText>
            </ListItem.HeadlineContent>
          </ListItem>
        </Column>
      </ModalBottomSheet>
    </Host>
  )
}
