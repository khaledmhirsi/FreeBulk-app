import { StyleSheet, View } from 'react-native'
import { WeeklyCard } from '../src/features/game'
import { AddSheet } from '../src/ui/AddSheet'
import { useAddSheet } from '../src/ui/add-sheet-control'
import { ScrollScreen } from '../src/ui/ScrollScreen'
import { SheetActions } from '../src/ui/SheetActions'
import { closeModal } from '../src/ui/useCloseModal'

/** The weekly review as its own sheet: Progress shows the same card inline; old links land here. */
export default function Weekly() {
  // Its own Add sheet: "Log a Meal" opens it here, as no tab has focus under this sheet.
  const sheet = useAddSheet()
  return (
    <>
      <SheetActions confirm={{ label: 'Done', onPress: () => closeModal() }} />
      <ScrollScreen>
        <View style={styles.body}>
          <WeeklyCard />
        </View>
      </ScrollScreen>
      <AddSheet {...sheet} />
    </>
  )
}

const styles = StyleSheet.create({
  body: { paddingHorizontal: 16, paddingTop: 8 },
})
