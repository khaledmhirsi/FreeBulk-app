import type { NutritionRecord, WeightRecord } from 'react-native-health-connect'
import { mealSyncIdentifier, weightSyncIdentifier } from './sync-core'

/**
 * The Health Connect half of the Health integration, decided without touching
 * the native module, plus the words each platform's Health UI uses.
 * ZERO React Native imports (the library import above is type-only) — tested under Node.
 */

/** `SdkAvailabilityStatus` from react-native-health-connect, copied so this file needs no runtime import. */
const SDK_AVAILABLE = 3
const SDK_UNAVAILABLE_PROVIDER_UPDATE_REQUIRED = 2

/**
 * `needs-update`: Health Connect is missing or out of date and Google Play can
 * fix it (Android 9 to 13 install it as an app). `unavailable`: this phone cannot
 * run it at all, or the module is not in this build.
 */
export function hcAvailability(status: number | null): 'available' | 'needs-update' | 'unavailable' {
  if (status === SDK_AVAILABLE) return 'available'
  if (status === SDK_UNAVAILABLE_PROVIDER_UPDATE_REQUIRED) return 'needs-update'
  return 'unavailable'
}

/** Health Connect's "entered by hand", which is what a logged meal or weigh-in is. */
const MANUAL_ENTRY = 3

/**
 * One logged meal as one Nutrition record. The client record id is the same
 * spelling HealthKit uses, so a rewrite with a higher version REPLACES the record
 * and the delete in sync.ts finds it. A blank macro is left out, never written as 0 g.
 */
export function nutritionRecord(
  meal: { id: string; version: number; loggedAt: number; kcal: number; proteinG: number | null; carbsG: number | null; fatG: number | null; name: string },
): NutritionRecord {
  return {
    recordType: 'Nutrition',
    startTime: new Date(meal.loggedAt).toISOString(),
    // Health Connect rejects an interval record whose end is not after its start.
    endTime: new Date(meal.loggedAt + 60_000).toISOString(),
    energy: { value: meal.kcal, unit: 'kilocalories' },
    ...(meal.proteinG != null && { protein: { value: meal.proteinG, unit: 'grams' } }),
    ...(meal.carbsG != null && { totalCarbohydrate: { value: meal.carbsG, unit: 'grams' } }),
    ...(meal.fatG != null && { totalFat: { value: meal.fatG, unit: 'grams' } }),
    name: meal.name,
    mealType: 0, // MealType.UNKNOWN: the log has no breakfast/lunch slot to report.
    metadata: { clientRecordId: mealSyncIdentifier(meal.id), clientRecordVersion: meal.version, recordingMethod: MANUAL_ENTRY },
  }
}

/**
 * One weigh-in, keyed by its local date like the HealthKit sample, so re-logging today replaces it.
 * `version` must be strictly greater on every rewrite (`nextSyncVersion`): an Undo puts back the
 * earlier weight with its earlier `loggedAt`, and a version of `loggedAt` left the replaced weight in Health.
 */
export function weightRecord(entry: { localDate: string; kg: number; loggedAt: number; version: number }): WeightRecord {
  return {
    recordType: 'Weight',
    time: new Date(entry.loggedAt).toISOString(),
    weight: { value: entry.kg, unit: 'kilograms' },
    metadata: { clientRecordId: weightSyncIdentifier(entry.localDate), clientRecordVersion: entry.version, recordingMethod: MANUAL_ENTRY },
  }
}

/** An `ExerciseType` key in plain words: "STRENGTH_TRAINING" -> "Strength Training". */
export function exerciseLabel(key: string | undefined): string {
  if (!key || key === 'OTHER_WORKOUT') return 'Workout'
  return key
    .toLowerCase()
    .split('_')
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(' ')
}

export interface HealthCopy {
  /** "Apple Health" / "Health Connect": section titles, row labels, "From …". */
  name: string
  sectionFooter: string
  toggleLabel: string
  /** The value shown instead of the switch when Health cannot be used. */
  unavailableValue: string
  /** Shown when Google Play can install or update Health Connect. Android only. */
  needsUpdateValue: string | null
  /** The alert after the permission screen closes. */
  connectResult(res: { prompted: boolean; granted?: number; requested?: number }): { title: string; message: string }
  privacyReads: string
  privacyWrites: string
  /** The end of the Privacy screen's erase row: what uninstalling alone leaves behind. */
  eraseLeftovers: string
}

const IOS_COPY: HealthCopy = {
  name: 'Apple Health',
  sectionFooter:
    'Reads steps, workouts, weight and active energy, and writes the meals and weigh-ins you log. iOS never tells apps which reads you allowed. To change access, open the Health app, then Sharing, Apps, FreeBulk. Or in Settings: Health, Data Access & Devices.',
  toggleLabel: 'Sync with Apple Health',
  unavailableValue: 'Unavailable on this device',
  needsUpdateValue: null,
  // iOS never reports whether READ access was granted, so neither message claims it.
  connectResult: (res) =>
    res.prompted
      ? { title: 'Done', message: 'If you allowed access, steps and workouts will appear as they sync.' }
      : { title: 'Health did not respond', message: 'You can manage access in the Health app: Sharing, then Apps, then FreeBulk.' },
  privacyReads:
    'Steps, active energy, workouts and weight, shown next to your log. Readings are not stored, not sent to your AI provider and not in backups, unless you add a Health weigh-in to your log yourself.',
  privacyWrites: 'The meals (calories, protein, carbs, fat) and weights you log.',
  eraseLeftovers: 'the saved API key in the device keychain and anything written to Apple Health',
}

const MANAGE_HC = 'You can change this in Health Connect: App permissions, then FreeBulk.'

const ANDROID_COPY: HealthCopy = {
  name: 'Health Connect',
  sectionFooter:
    'Reads steps, exercise, weight and active calories, and writes the meals and weigh-ins you log. Android shows FreeBulk which of these you allowed. To change access, open Health Connect, then App permissions, FreeBulk.',
  toggleLabel: 'Sync with Health Connect',
  unavailableValue: 'Not supported on this phone',
  needsUpdateValue: 'Install or update from Google Play',
  // Android does report grants, so these messages can say what happened.
  connectResult: (res) => {
    if (!res.prompted) return { title: 'Health Connect did not respond', message: MANAGE_HC }
    if (!res.granted) return { title: 'Nothing allowed', message: `FreeBulk will not read or write anything. ${MANAGE_HC}` }
    if (res.requested != null && res.granted < res.requested)
      return { title: 'Connected', message: `Some access is allowed. FreeBulk uses what it can. ${MANAGE_HC}` }
    return { title: 'Connected', message: 'Steps and exercise will appear as they sync, and the meals you log go to Health Connect.' }
  },
  privacyReads:
    'Steps, active calories, exercise and weight, shown next to your log. Readings are not stored, not sent to your AI provider and not in backups, unless you add a Health Connect weigh-in to your log yourself.',
  privacyWrites: 'The meals (calories, protein, carbs, fat) and weights you log.',
  eraseLeftovers: 'anything written to Health Connect',
}

/** The Health words for a platform; null where there is no Health integration (web). */
export function healthCopyFor(os: string): HealthCopy | null {
  return os === 'ios' ? IOS_COPY : os === 'android' ? ANDROID_COPY : null
}
