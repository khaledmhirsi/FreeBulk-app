import { Platform } from 'react-native'
import * as healthconnect from './healthconnect'
import { healthCopyFor } from './health-core'
import * as healthkit from './healthkit'

/**
 * The one Health entry point for the app: Apple Health on iOS, Health Connect on
 * Android, the same functions on both. Both adapters load their native module
 * lazily, so importing this file never loads native code.
 */
export type { AuthResult, HealthAvailability, HealthReadout } from './healthkit'

const impl = Platform.OS === 'android' ? healthconnect : healthkit

/** True where a Health integration exists (iOS, Android). */
export const HEALTH_PLATFORM = Platform.OS === 'ios' || Platform.OS === 'android'

/** The Health words for this phone; null on web. */
export const healthCopy = healthCopyFor(Platform.OS)

export const { availability, requestPermissions, readToday, writeMeal, writeWeight, deleteMeal, deleteAllWritten } = impl

/** Opens Health Connect's settings (Android). iOS has no API that opens the Health app's sharing page. */
export const manageAccess: (() => Promise<void>) | null = Platform.OS === 'android' ? healthconnect.manageAccess : null
