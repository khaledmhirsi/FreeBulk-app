import { Platform } from 'react-native'
import { mealSyncIdentifier, weightSyncIdentifier, workoutLabel } from './sync-core'
import { named } from '../diagnostics/errors'

/**
 * HealthKit.
 *
 * THE CONSTRAINT THAT SHAPES THIS WHOLE FILE: on iOS, a READ permission never
 * reports whether it was granted. `requestAuthorization` resolves the same way
 * whether the user tapped Allow or Don't Allow, by design — Apple treats "this
 * app knows you declined to share heart data" as itself a privacy leak.
 *
 * So there is no such thing as "check if we have read access". The only honest
 * signal is whether a query returns anything, and an empty result is genuinely
 * ambiguous: no permission, or no data. Every function here is written to be
 * correct under that ambiguity rather than pretending it can tell the difference.
 *
 * Everything is dynamically imported. The module is iOS-only and pulls in a
 * native Nitro module; importing it eagerly would break Android and make the
 * whole app fail to start if the pod were ever missing.
 */

/** `needs-update` is Android only: Google Play can install or update Health Connect. */
export type HealthAvailability = 'available' | 'unavailable' | 'needs-update' | 'not-ios'

export interface HealthReadout {
  /** Steps today. Null means "we got nothing", which may mean no permission. */
  stepsToday: number | null
  activeEnergyToday: number | null
  latestWeightKg: number | null
  /** When that weigh-in was taken (ms). Log Weight offers it only if it is from today. */
  latestWeightAt: number | null
  /** Workouts recorded in Health today; null when none came back. Marks a training day, never adds calories. */
  workoutsToday: number | null
  /** The first of them in plain words ("Strength Training"). */
  firstWorkoutName: string | null
  /** True only if at least one query returned data — the closest thing to proof. */
  anyDataReturned: boolean
}

/** The identifiers we ask for. Minimum scope: every one is used by a feature. */
const READ_TYPES = [
  'HKQuantityTypeIdentifierStepCount',
  'HKQuantityTypeIdentifierActiveEnergyBurned',
  'HKQuantityTypeIdentifierBodyMass',
  'HKWorkoutTypeIdentifier',
] as const

const WRITE_TYPES = [
  'HKQuantityTypeIdentifierDietaryEnergyConsumed',
  'HKQuantityTypeIdentifierDietaryProtein',
  'HKQuantityTypeIdentifierDietaryCarbohydrates',
  'HKQuantityTypeIdentifierDietaryFatTotal',
  'HKQuantityTypeIdentifierBodyMass',
] as const

async function load() {
  if (Platform.OS !== 'ios') return null
  try {
    return await import('@kingstinct/react-native-healthkit')
  } catch {
    // The pod is not in this build. Not fatal — the app works without Health.
    return null
  }
}

export async function availability(): Promise<HealthAvailability> {
  if (Platform.OS !== 'ios') return 'not-ios'
  const hk = await load()
  if (!hk) return 'unavailable'
  try {
    // Sync in v14, despite the name reading like a query.
    return hk.isHealthDataAvailable() ? 'available' : 'unavailable'
  } catch {
    return 'unavailable'
  }
}

export interface AuthResult {
  /** The sheet was presented and dismissed without throwing. */
  prompted: boolean
  /**
   * Whether WRITE access was granted. Unlike reads, iOS does report this — so it
   * is the one authorization fact we can state truthfully.
   */
  canWrite: boolean
  error: string | null
  /** Android only (iOS never says): how many of the `requested` permissions were granted. */
  granted?: number
  requested?: number
}

/**
 * Present the Health permission sheet.
 *
 * Returns `prompted: true` when the sheet completed. That is NOT the same as
 * "the user granted anything", and the UI must not claim it is. If the user has
 * already answered once, iOS silently does nothing and this still resolves —
 * which is why the Settings screen has to link out to the Health app rather than
 * offer a "try again" button that would appear to do nothing.
 */
export async function requestPermissions(): Promise<AuthResult> {
  const hk = await load()
  if (!hk) return { prompted: false, canWrite: false, error: 'Apple Health is not available in this build.' }

  try {
    // v14 takes ONE object with toRead / toShare, not two positional arrays.
    await hk.requestAuthorization({
      toRead: READ_TYPES as never,
      toShare: WRITE_TYPES as never,
    })

    let canWrite = false
    try {
      // Synchronous in v14. Write status IS reported by iOS, unlike read status,
      // so this is the one authorization fact we can state truthfully.
      const status = hk.authorizationStatusFor(
        'HKQuantityTypeIdentifierDietaryEnergyConsumed' as never,
      )
      canWrite = status === 2 || String(status).toLowerCase().includes('shar')
    } catch {
      canWrite = false
    }

    return { prompted: true, canWrite, error: null }
  } catch (e) {
    return { prompted: false, canWrite: false, error: named('HEALTHKIT-REQUEST', 'Health request failed.', e) }
  }
}

/**
 * Read today's activity.
 *
 * Written to degrade rather than throw: a denied read and an empty day are
 * indistinguishable here, and both must produce a usable app.
 *
 * Cumulative types go through a STATISTICS query, never a sum of raw samples:
 * an iPhone and an Apple Watch both record steps for the same walk, and only
 * HealthKit's statistics engine de-duplicates overlapping sources. Summing
 * samples double-counts anyone who wears a watch.
 */
export async function readToday(now: number): Promise<HealthReadout> {
  const empty: HealthReadout = {
    stepsToday: null,
    activeEnergyToday: null,
    latestWeightKg: null,
    latestWeightAt: null,
    workoutsToday: null,
    firstWorkoutName: null,
    anyDataReturned: false,
  }

  const hk = await load()
  if (!hk) return empty

  const startDate = new Date(now)
  startDate.setHours(0, 0, 0, 0)
  const endDate = new Date(now)
  const filter = { date: { startDate, endDate } }

  const out: HealthReadout = { ...empty }

  try {
    const steps = await hk.queryStatisticsForQuantity('HKQuantityTypeIdentifierStepCount', ['cumulativeSum'], {
      filter,
      unit: 'count',
    })
    out.stepsToday = steps.sumQuantity ? Math.round(steps.sumQuantity.quantity) : null
  } catch {
    out.stepsToday = null
  }

  try {
    const energy = await hk.queryStatisticsForQuantity('HKQuantityTypeIdentifierActiveEnergyBurned', ['cumulativeSum'], {
      filter,
      unit: 'kcal',
    })
    out.activeEnergyToday = energy.sumQuantity ? Math.round(energy.sumQuantity.quantity) : null
  } catch {
    out.activeEnergyToday = null
  }

  try {
    const weights = await hk.queryQuantitySamples('HKQuantityTypeIdentifierBodyMass', {
      limit: 1,
      ascending: false,
      unit: 'kg',
    })
    out.latestWeightKg = weights[0]?.quantity ?? null
    out.latestWeightAt = weights[0] ? new Date(weights[0].startDate).getTime() : null
  } catch {
    out.latestWeightKg = null
  }

  // Count and type only. A workout's own energy is already inside today's active
  // energy above, so reading it here would count the same calories twice.
  try {
    const workouts = await hk.queryWorkoutSamples({ filter, limit: 0, ascending: true })
    if (workouts.length > 0) {
      out.workoutsToday = workouts.length
      // Numeric enum: the reverse lookup gives the key ("traditionalStrengthTraining").
      out.firstWorkoutName = workoutLabel(hk.WorkoutActivityType[workouts[0]!.workoutActivityType])
    }
  } catch {
    out.workoutsToday = null
  }

  out.anyDataReturned =
    out.stepsToday != null || out.activeEnergyToday != null || out.latestWeightKg != null || out.workoutsToday != null

  return out
}

/**
 * HealthKit's own de-duplication keys. A save with a sync identifier that already
 * exists REPLACES the old sample when the version is higher and is ignored
 * otherwise — so re-syncing a day is safe, and an edited meal bumps the version.
 * (HKExternalUUID, used before, is only a label; HealthKit never dedupes on it.)
 */
function syncMetadata(identifier: string, version: number) {
  return { HKSyncIdentifier: identifier, HKSyncVersion: version }
}

/**
 * Write one logged meal.
 *
 * ONE food correlation per meal, not seven orphan samples — a meal written as
 * loose nutrient samples clutters the user's Health record with rows that have
 * no relationship to each other and cannot be deleted as a unit.
 */
export async function writeMeal(meal: {
  id: string
  /** Must be strictly greater on every rewrite (`nextSyncVersion`), or HealthKit keeps the old sample. */
  version: number
  loggedAt: number
  kcal: number
  /** Null = the user left it blank: no sample, rather than a made-up 0 g. */
  proteinG: number | null
  carbsG: number | null
  fatG: number | null
  name: string
}): Promise<boolean> {
  const hk = await load()
  if (!hk) return false

  try {
    const date = new Date(meal.loggedAt)
    const metadata = { ...syncMetadata(mealSyncIdentifier(meal.id), meal.version), HKFoodType: meal.name }

    // Five positional args in v14: (type, samples, start, end, metadata).
    await hk.saveCorrelationSample(
      'HKCorrelationTypeIdentifierFood',
      (
        [
          ['HKQuantityTypeIdentifierDietaryEnergyConsumed', 'kcal', meal.kcal],
          ['HKQuantityTypeIdentifierDietaryProtein', 'g', meal.proteinG],
          ['HKQuantityTypeIdentifierDietaryCarbohydrates', 'g', meal.carbsG],
          ['HKQuantityTypeIdentifierDietaryFatTotal', 'g', meal.fatG],
        ] as const
      )
        .filter(([, , quantity]) => quantity != null)
        .map(([quantityType, unit, quantity]) => ({ quantityType, unit, quantity: quantity as number, startDate: date, endDate: date })),
      date,
      date,
      metadata,
    )
    return true
  } catch {
    return false
  }
}

/** Write one weigh-in. One per local day, keyed by date, so re-logging today replaces it (`version` as in `writeMeal`). */
export async function writeWeight(entry: { localDate: string; kg: number; loggedAt: number; version: number }): Promise<boolean> {
  const hk = await load()
  if (!hk) return false
  try {
    const date = new Date(entry.loggedAt)
    await hk.saveQuantitySample(
      'HKQuantityTypeIdentifierBodyMass',
      'kg',
      entry.kg,
      date,
      date,
      syncMetadata(weightSyncIdentifier(entry.localDate), entry.version) as never,
    )
    return true
  } catch {
    return false
  }
}

/**
 * Remove a meal's Food correlation (its nutrient samples go with it). True when
 * Health no longer holds the sample, including when it never did; false when the
 * delete could not run.
 */
export function deleteMeal(id: string): Promise<boolean> {
  return deleteByIdentifier('HKCorrelationTypeIdentifierFood', mealSyncIdentifier(id))
}

/** What `writeMeal` and `writeWeight` save as. */
const WRITTEN_TYPES = ['HKCorrelationTypeIdentifierFood', 'HKQuantityTypeIdentifierBodyMass'] as const

/**
 * Erase: remove everything this app wrote, however much. HealthKit deletes only an app's own
 * samples, so the filter is all of time and needs no list of ids. Resolves to how many went, so
 * the caller asks again until it is 0; null when a delete could not run.
 */
export async function deleteAllWritten(): Promise<number | null> {
  const hk = await load()
  if (!hk) return null
  let removed = 0
  let failed = false
  for (const type of WRITTEN_TYPES) {
    try {
      removed += await hk.deleteObjects(type, { date: { startDate: new Date(0) } })
    } catch {
      failed = true
    }
  }
  return failed ? null : removed
}

async function deleteByIdentifier(type: (typeof WRITTEN_TYPES)[number], syncIdentifier: string): Promise<boolean> {
  const hk = await load()
  if (!hk) return false
  try {
    await hk.deleteObjects(type, {
      // No operator given: the library compares with equalTo.
      metadata: { withMetadataKey: 'HKSyncIdentifier', value: syncIdentifier },
    })
    return true
  } catch {
    return false
  }
}
