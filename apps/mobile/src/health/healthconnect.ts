import { Platform } from 'react-native'
import type { Permission } from 'react-native-health-connect'
import type { AuthResult, HealthAvailability, HealthReadout } from './healthkit'
import { exerciseLabel, hcAvailability, nutritionRecord, weightRecord } from './health-core'
import { mealSyncIdentifier } from './sync-core'
import { named } from '../diagnostics/errors'

/**
 * Health Connect: the Android twin of healthkit.ts, same functions, same types.
 *
 * Unlike iOS, Android reports which permissions were granted, so
 * `requestPermissions` returns the count and the Profile alert can say what
 * happened. A read without permission throws; every read here catches and
 * returns null, so a partial grant still gives a working app.
 *
 * The module is imported lazily for the same reason as HealthKit: Expo Go and
 * vitest must never load native code, and a build without the module must
 * still start.
 */

/** Minimum scope: every one is used by a feature. Mirrored in app.config.ts `android.permissions`. */
const PERMISSIONS: Permission[] = [
  { accessType: 'read', recordType: 'Steps' },
  { accessType: 'read', recordType: 'ActiveCaloriesBurned' },
  { accessType: 'read', recordType: 'ExerciseSession' },
  { accessType: 'read', recordType: 'Weight' },
  { accessType: 'write', recordType: 'Nutrition' },
  { accessType: 'write', recordType: 'Weight' },
]

type HC = typeof import('react-native-health-connect')

async function loadModule(): Promise<HC | null> {
  if (Platform.OS !== 'android') return null
  try {
    return await import('react-native-health-connect')
  } catch {
    // Not in this build (Expo Go). Not fatal: the app works without Health.
    return null
  }
}

/** Status 3 = available. The client must be initialised once per process before any other call. */
let ready: Promise<HC | null> | null = null
function load(): Promise<HC | null> {
  ready ??= (async () => {
    const hc = await loadModule()
    if (!hc) return null
    try {
      if (hcAvailability(await hc.getSdkStatus()) !== 'available') return null
      return (await hc.initialize()) ? hc : null
    } catch {
      return null
    }
  })().then((hc) => {
    // Do not cache a miss: the user may install or update Health Connect and come back.
    if (!hc) ready = null
    return hc
  })
  return ready
}

export async function availability(): Promise<HealthAvailability> {
  if (Platform.OS !== 'android') return 'not-ios'
  const hc = await loadModule()
  if (!hc) return 'unavailable'
  try {
    return hcAvailability(await hc.getSdkStatus())
  } catch {
    return 'unavailable'
  }
}

export async function requestPermissions(): Promise<AuthResult> {
  const hc = await load()
  if (!hc) return { prompted: false, canWrite: false, error: 'Health Connect is not available on this phone.' }
  try {
    const granted = await hc.requestPermission(PERMISSIONS)
    const has = (p: Permission) => granted.some((g) => g.accessType === p.accessType && g.recordType === p.recordType)
    return {
      prompted: true,
      canWrite: has({ accessType: 'write', recordType: 'Nutrition' }),
      error: null,
      granted: PERMISSIONS.filter(has).length,
      requested: PERMISSIONS.length,
    }
  } catch (e) {
    return { prompted: false, canWrite: false, error: named('HEALTHCONNECT-REQUEST', 'Health Connect request failed.', e) }
  }
}

/** Opens Health Connect's own settings, where access is changed after the first answer. */
export async function manageAccess(): Promise<void> {
  const hc = await loadModule()
  hc?.openHealthConnectSettings()
}

/**
 * Today's activity. Steps and active calories go through AGGREGATE, never a sum
 * of records: a phone and a watch both write steps for the same walk, and only
 * Health Connect's aggregation de-duplicates them (same reason healthkit.ts uses
 * a statistics query).
 */
export async function readToday(now: number): Promise<HealthReadout> {
  const out: HealthReadout = {
    stepsToday: null,
    activeEnergyToday: null,
    latestWeightKg: null,
    latestWeightAt: null,
    workoutsToday: null,
    firstWorkoutName: null,
    anyDataReturned: false,
  }
  const hc = await load()
  if (!hc) return out

  const start = new Date(now)
  start.setHours(0, 0, 0, 0)
  const today = { operator: 'between', startTime: start.toISOString(), endTime: new Date(now).toISOString() } as const

  try {
    const steps = await hc.aggregateRecord({ recordType: 'Steps', timeRangeFilter: today })
    // No contributing app means no data, not zero steps.
    out.stepsToday = steps.dataOrigins.length ? Math.round(steps.COUNT_TOTAL ?? 0) : null
  } catch {
    out.stepsToday = null
  }

  try {
    const energy = await hc.aggregateRecord({ recordType: 'ActiveCaloriesBurned', timeRangeFilter: today })
    out.activeEnergyToday = energy.dataOrigins.length ? Math.round(energy.ACTIVE_CALORIES_TOTAL?.inKilocalories ?? 0) : null
  } catch {
    out.activeEnergyToday = null
  }

  try {
    const { records } = await hc.readRecords('Weight', {
      timeRangeFilter: { operator: 'before', endTime: new Date(now).toISOString() },
      ascendingOrder: false,
      pageSize: 1,
    })
    out.latestWeightKg = records[0]?.weight.inKilograms ?? null
    out.latestWeightAt = records[0] ? new Date(records[0].time).getTime() : null
  } catch {
    out.latestWeightKg = null
  }

  // Count and type only: a session's calories are already inside today's active calories.
  try {
    const { records } = await hc.readRecords('ExerciseSession', { timeRangeFilter: today, ascendingOrder: true })
    if (records.length > 0) {
      out.workoutsToday = records.length
      const type = records[0]!.exerciseType
      out.firstWorkoutName = exerciseLabel(Object.keys(hc.ExerciseType).find((k) => hc.ExerciseType[k as keyof HC['ExerciseType']] === type))
    }
  } catch {
    out.workoutsToday = null
  }

  out.anyDataReturned =
    out.stepsToday != null || out.activeEnergyToday != null || out.latestWeightKg != null || out.workoutsToday != null
  return out
}

/** One Nutrition record per meal; a higher `version` replaces the earlier record with the same client id. */
export async function writeMeal(meal: Parameters<typeof nutritionRecord>[0]): Promise<boolean> {
  const hc = await load()
  if (!hc) return false
  try {
    await hc.insertRecords([nutritionRecord(meal)])
    return true
  } catch {
    return false
  }
}

export async function writeWeight(entry: Parameters<typeof weightRecord>[0]): Promise<boolean> {
  const hc = await load()
  if (!hc) return false
  try {
    await hc.insertRecords([weightRecord(entry)])
    return true
  } catch {
    return false
  }
}

export function deleteMeal(id: string): Promise<boolean> {
  return deleteByClientId('Nutrition', mealSyncIdentifier(id))
}

/**
 * Erase: remove everything this app wrote, however much. Health Connect deletes only the calling
 * app's records, so the range is all of time and needs no list of ids. It takes the whole range in
 * one call and reports no count: 0 means nothing is left, null that a delete could not run.
 */
export async function deleteAllWritten(): Promise<number | null> {
  const hc = await load()
  if (!hc) return null
  const always = { operator: 'between', startTime: new Date(0).toISOString(), endTime: '2100-01-01T00:00:00.000Z' } as const
  let failed = false
  for (const type of ['Nutrition', 'Weight'] as const) {
    try {
      await hc.deleteRecordsByTimeRange(type, always)
    } catch {
      failed = true
    }
  }
  return failed ? null : 0
}

/** True when Health Connect no longer holds the record, including when it never did. */
async function deleteByClientId(type: 'Nutrition', clientRecordId: string): Promise<boolean> {
  const hc = await load()
  if (!hc) return false
  try {
    await hc.deleteRecordsByUuids(type, [], [clientRecordId])
    return true
  } catch {
    return false
  }
}
