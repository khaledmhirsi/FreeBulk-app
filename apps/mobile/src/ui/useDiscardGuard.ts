import { router, useNavigation, type NativeStackNavigationProp } from 'expo-router'
import { usePreventRemove, type ParamListBase } from 'expo-router/react-navigation'
import { useRef } from 'react'
import { Alert } from 'react-native'

/** While `dirty`, any Back asks first. `leave()` is for a finished save: it goes back without asking. */
export function useDiscardGuard(dirty: boolean): { leave: () => void } {
  const navigation = useNavigation<NativeStackNavigationProp<ParamListBase>>()
  const leaving = useRef(false)
  usePreventRemove(dirty, ({ data }) => {
    if (leaving.current) {
      navigation.dispatch(data.action)
      return
    }
    Alert.alert('Discard changes?', 'Your edits on this page have not been saved.', [
      { text: 'Keep Editing', style: 'cancel' },
      { text: 'Discard', style: 'destructive', onPress: () => navigation.dispatch(data.action) },
    ])
  })
  return {
    leave: () => {
      leaving.current = true
      router.back()
    },
  }
}
