import { describe, expect, it } from 'vitest'
import { PROVIDER_MODELS, type ProviderId } from '@nutai/prompt'
import { ONBOARDING_DONE_KEY } from '../onboarding/done-key'
import { EXPORT_TABLES, WIPE_ONLY_TABLES } from './backup-core'
import { attemptAll, BACKUPS_DIR, CAMERA_CACHE_DIR, ERASE_PLAN, eraseFailureMessage, HealthLeftoversError, IMAGE_MANIPULATOR_CACHE_DIR, IMAGE_PICKER_CACHE_DIR, MEALS_DIR, PICKER_CACHE_DIR } from './erase-core'

describe('what "Erase everything" erases', () => {
  it('clears the credential slot of every provider the app knows, openrouter included', () => {
    const all = Object.keys(PROVIDER_MODELS) as ProviderId[]
    expect([...ERASE_PLAN.credentialProviders].sort()).toEqual([...all].sort())
    expect(ERASE_PLAN.credentialProviders).toContain('openrouter')
  })

  it('deletes the meal photos, the plaintext backup exports and the camera and picker temp copies', () => {
    expect(ERASE_PLAN.directories).toEqual([MEALS_DIR, BACKUPS_DIR, CAMERA_CACHE_DIR, PICKER_CACHE_DIR, IMAGE_PICKER_CACHE_DIR, IMAGE_MANIPULATOR_CACHE_DIR])
    // The names expo-camera and expo-document-picker write their temp copies under, on both platforms.
    expect(CAMERA_CACHE_DIR).toEqual({ root: 'cache', name: 'Camera' })
    expect(PICKER_CACHE_DIR).toEqual({ root: 'cache', name: 'DocumentPicker' })
    expect(IMAGE_PICKER_CACHE_DIR).toEqual({ root: 'cache', name: 'ImagePicker' })
    expect(ERASE_PLAN.directories).toContainEqual({ root: 'cache', name: 'ImagePicker' })
    expect(MEALS_DIR).toEqual({ root: 'document', name: 'meals' })
    expect(BACKUPS_DIR).toEqual({ root: 'cache', name: 'backups' })
  })

  it('erase plan covers the image manipulator cache', () => {
    expect(ERASE_PLAN.directories).toContainEqual({ root: 'cache', name: 'ImageManipulator' })
  })

  it('clears every kv-store key and every user table, children before parents', () => {
    expect(ERASE_PLAN.kvKeys).toEqual([ONBOARDING_DONE_KEY])
    expect(new Set(ERASE_PLAN.tables)).toEqual(new Set([...EXPORT_TABLES, ...WIPE_ONLY_TABLES]))
    // The describe draft lives in settings.
    expect(ERASE_PLAN.tables).toContain('settings')
    expect(ERASE_PLAN.tables.indexOf('log_items')).toBeLessThan(ERASE_PLAN.tables.indexOf('meals'))
  })
})

describe('an erase reports failures only after trying everything', () => {
  it('runs every step even when earlier ones throw, and returns the failures in order', async () => {
    const ran: number[] = []
    const failures = await attemptAll([
      () => { ran.push(1); throw new Error('a') },
      async () => { ran.push(2) },
      async () => { ran.push(3); throw new Error('b') },
    ])
    expect(ran).toEqual([1, 2, 3])
    expect(failures.map((e) => (e as Error).message)).toEqual(['a', 'b'])
  })

  it('names Apple Health leftovers and where to remove them', () => {
    expect(eraseFailureMessage([])).toBeNull()
    const msg = eraseFailureMessage([new HealthLeftoversError()])!
    expect(msg).toContain('could not be removed from Apple Health')
    expect(msg).toContain('Health app')
    expect(eraseFailureMessage([new Error('keychain')])).toMatch(/could not be erased/)
  })

  it('names Health Connect, not Apple Health, on Android', () => {
    const msg = new HealthLeftoversError('android').message
    expect(msg).toContain('could not be removed from Health Connect')
    expect(msg).not.toContain('Apple')
  })
})
