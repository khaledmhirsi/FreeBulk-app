import { Alert } from 'react-native'
import { installCrashAlerts, type CrashDeps } from './crash-core'

/** Imported once, for its side effect, by the root layout. */
const g = globalThis as { ErrorUtils?: CrashDeps['errorUtils']; HermesInternal?: CrashDeps['hermes'] }
installCrashAlerts({
  dev: __DEV__,
  show: (title, body) => Alert.alert(title, body),
  ...(g.ErrorUtils ? { errorUtils: g.ErrorUtils } : {}),
  ...(g.HermesInternal ? { hermes: g.HermesInternal } : {}),
})
