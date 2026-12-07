import { PROVIDER_MODELS, type ProviderId } from '@nutai/prompt'
import { ONBOARDING_DONE_KEY } from '../onboarding/done-key'
import { EXPORT_TABLES, WIPE_ONLY_TABLES } from './backup-core'

/**
 * Everything "Erase everything" must remove, in one tested place. resetEverything()
 * in repo.ts is a thin loop over this; a new provider, table or directory added
 * to the lists below is erased without anyone remembering to.
 */

export interface AppDir {
  root: 'document' | 'cache'
  name: string
}

/** Meal photos copied out of the camera's temp files (scan/capture.ts). */
export const MEALS_DIR: AppDir = { root: 'document', name: 'meals' }
/** Plaintext JSON exports handed to the share sheet (data/backup.ts). */
export const BACKUPS_DIR: AppDir = { root: 'cache', name: 'backups' }

/** expo-camera's temp shots (cache/Camera on iOS and Android); a meal photo is copied out of here. */
export const CAMERA_CACHE_DIR: AppDir = { root: 'cache', name: 'Camera' }
/** expo-document-picker's copies (copyToCacheDirectory: cache/DocumentPicker), e.g. a picked backup file. */
export const PICKER_CACHE_DIR: AppDir = { root: 'cache', name: 'DocumentPicker' }
/** expo-image-picker's full-size copies of picked gallery photos (cache/ImagePicker on iOS and Android). */
export const IMAGE_PICKER_CACHE_DIR: AppDir = { root: 'cache', name: 'ImagePicker' }
/** expo-image-manipulator's resized copy of every scanned photo (cache/ImageManipulator). */
export const IMAGE_MANIPULATOR_CACHE_DIR: AppDir = { root: 'cache', name: 'ImageManipulator' }

export const ERASE_PLAN = {
  // Every provider's Keychain slot (API key and OAuth/CLI token share it), from the catalogue itself.
  credentialProviders: Object.keys(PROVIDER_MODELS) as ProviderId[],
  directories: [MEALS_DIR, BACKUPS_DIR, CAMERA_CACHE_DIR, PICKER_CACHE_DIR, IMAGE_PICKER_CACHE_DIR, IMAGE_MANIPULATOR_CACHE_DIR],
  kvKeys: [ONBOARDING_DONE_KEY],
  // Children before parents, so foreign keys never block the wipe. Includes settings (the describe draft).
  tables: [...([...EXPORT_TABLES] as string[]).reverse(), ...WIPE_ONLY_TABLES] as string[],
} as const

/** Runs every step even when some fail, so one failure never stops the rest of an erase. */
export async function attemptAll(steps: readonly (() => unknown)[]): Promise<unknown[]> {
  const failures: unknown[] = []
  for (const step of steps) {
    try {
      await step()
    } catch (e) {
      failures.push(e)
    }
  }
  return failures
}

/** Thrown when Health was asked to delete what this app wrote and could not confirm that all of it went. */
export class HealthLeftoversError extends Error {
  constructor(platform: 'ios' | 'android' = 'ios') {
    super(
      platform === 'android'
        ? 'Some meals or weights could not be removed from Health Connect. Remove them in Health Connect: Data and access, then Nutrition, and Body measurements for weight.'
        : 'Some meals or weights could not be removed from Apple Health. Remove them in the Health app: Browse → Nutrition, and Body Measurements for weight.',
    )
  }
}

/** What the user is told after an erase that left something behind; null when nothing was. */
export function eraseFailureMessage(failures: readonly unknown[]): string | null {
  if (!failures.length) return null
  const health = failures.filter((f): f is HealthLeftoversError => f instanceof HealthLeftoversError)
  const other = failures.length - health.length
  return [
    ...health.map((h) => h.message),
    ...(other ? ['Some app data could not be erased. Run Erase Everything again from Profile.'] : []),
  ].join('\n\n')
}
