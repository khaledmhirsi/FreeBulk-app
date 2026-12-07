import { StaplesList } from '../src/features/coach/StaplesList'
import { ScrollScreen } from '../src/ui/ScrollScreen'
import { SheetActions } from '../src/ui/SheetActions'
import { closeModal } from '../src/ui/useCloseModal'

/** The staples list on its own (deep link and the Fast tab's Staples List row); My Meals shows the same list as a section. */
export default function Staples() {
  return (
    <>
      <SheetActions confirm={{ label: 'Done', onPress: () => closeModal() }} />
      <ScrollScreen>
        <StaplesList />
      </ScrollScreen>
    </>
  )
}
