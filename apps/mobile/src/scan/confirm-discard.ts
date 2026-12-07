import { Alert } from 'react-native'
import { discardScan } from './orchestrator'

/** "Discard Scan" asks first: the photo is not recoverable. */
export function confirmDiscardScan(photoUri: string, after?: () => void): void {
  Alert.alert('Discard this meal scan?', photoUri ? 'Its photo is deleted and nothing is logged.' : 'Nothing is logged.', [
    { text: 'Keep Scan', style: 'cancel' },
    { text: 'Discard Scan', style: 'destructive', onPress: () => void discardScan(photoUri).then(after) },
  ])
}
