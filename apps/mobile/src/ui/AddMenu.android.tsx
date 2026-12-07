import { Box, Host, Shape, Surface } from '@expo/ui/jetpack-compose'
import { clip, combinedClickable, semantics, Shapes, size } from '@expo/ui/jetpack-compose/modifiers'
import { router } from 'expo-router'
import { StyleSheet, View } from 'react-native'
import { useTheme } from '../theme/ThemeProvider'
import { AddSheet } from './AddSheet'
import { openAddMenu, useAddSheet } from './add-sheet-control'
import { ComposeIcon } from './ComposeIcon.android'

/** FAB size and margin in dp; UndoBar.tsx mirrors these to anchor above the FAB. */
const FAB_SIZE = 56
const FAB_MARGIN = 16

/** Bottom padding a scrolling screen needs so its last row scrolls clear of the FAB (16 + 56 + 16). */
export const ADD_MENU_CLEARANCE = FAB_MARGIN + FAB_SIZE + FAB_MARGIN

/**
 * Android: a standard icon-only Material 3 FAB above the navigation bar, opening
 * a modal bottom sheet of logging actions. Icon-only so it covers little content
 * and never reads as a second "Log" next to row actions.
 *
 * `inTitleRow` renders nothing: the FAB is Android's "+", and the screen mounts that one separately.
 * `onPress`: in place of openAddMenu on tap, for a screen that must close its own sheet first.
 */
export function AddMenu({ inTitleRow = false, onPress = () => openAddMenu() }: { inTitleRow?: boolean; onPress?: () => void }) {
  // Before any hook: a second instance would register its own sheet and steal openAddMenu from the FAB's.
  return inTitleRow ? null : <Fab onPress={onPress} />
}

function Fab({ onPress }: { onPress: () => void }) {
  const theme = useTheme()
  const sheet = useAddSheet()
  return (
    <>
      <View style={styles.fab} pointerEvents="box-none">
        <Host matchContents>
          {/* A FAB-shaped Surface, not FloatingActionButton: the FAB's own click eats long presses.
              Tap opens the sheet; long press skips it and opens the camera. */}
          <Surface
            color={theme.tintContainer}
            shape={Shape.RoundedCorner({ cornerRadii: { topStart: 16, topEnd: 16, bottomStart: 16, bottomEnd: 16 } })}
            shadowElevation={6}
            modifiers={[
              size(FAB_SIZE, FAB_SIZE),
              clip(Shapes.RoundedCorner(16)),
              semantics({ contentDescription: 'Add to log' }),
              combinedClickable({ onClick: onPress, onLongClick: () => router.push('/camera') }),
            ]}
          >
            <Box contentAlignment="center" modifiers={[size(FAB_SIZE, FAB_SIZE)]}>
              {/* A Compose icon, not an RNHostView one: the RN view inside swallowed taps on the button's centre. */}
              <ComposeIcon name="add" tint={theme.onTintContainer} />
            </Box>
          </Surface>
        </Host>
      </View>

      <AddSheet {...sheet} />
    </>
  )
}

const styles = StyleSheet.create({
  // Screens mount this BEFORE their scroll view, so without a z-order the list
  // paints over it. zIndex orders the React siblings; elevation does the same
  // for the native views (6 is the Material resting elevation for a FAB).
  fab: { position: 'absolute', right: FAB_MARGIN, bottom: FAB_MARGIN, zIndex: 1, elevation: 6 },
})
