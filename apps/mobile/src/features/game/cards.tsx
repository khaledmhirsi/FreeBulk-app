import { AccessibilityInfo, StyleSheet } from 'react-native'
import { weekdayName } from '../../data/date-utils'
import { useTheme } from '../../theme/ThemeProvider'
import { haptics } from '../../ui/haptics'
import { ListRow, ListSection } from '../../ui/List'
import { toggleCreatine } from './game'

/** Food's creatine tick for the day on screen. Food renders it only once tracking is switched on in Profile. */
export function CreatineRow({ date, done, isToday }: { date: string; done: boolean; isToday: boolean }) {
  const theme = useTheme()
  const day = isToday ? 'today' : weekdayName(date)
  const tick = () => {
    haptics.lightTap()
    void toggleCreatine(date).then((on) =>
      AccessibilityInfo.announceForAccessibility(on ? `Creatine ticked for ${day}.` : `Creatine tick removed for ${day}.`),
    )
  }
  return (
    <ListSection inset={false} style={styles.flush}>
      <ListRow
        title="Creatine"
        subtitle={done ? (isToday ? 'Done today' : `Taken ${day}`) : 'Tap when you have taken it'}
        icon="bolt"
        iconColor={theme.indigo}
        accessory={done ? 'check' : 'none'}
        onPress={tick}
        accessibilityRole="switch"
        selected={done}
        accessibilityLabel={`Creatine, ${done ? (isToday ? 'done today' : `taken ${day}`) : 'not ticked yet'}`}
      />
    </ListSection>
  )
}

const styles = StyleSheet.create({
  flush: { marginTop: 0 },
})
