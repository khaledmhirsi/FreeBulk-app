/** Saving a photo to the gallery, with the messages the user sees. No React Native or Expo imports. */
import { named } from '../diagnostics/errors'
import { shouldAutoSave, type PhotoSource, type ScanMode } from './photo-rules'

export type SaveDeps = {
  ensurePermission: () => Promise<boolean>
  save: (uri: string) => Promise<void>
  notify: (message: string) => void
}

export type AutoSaveDeps = {
  hasPermission: () => Promise<boolean>
  save: (uri: string) => Promise<void>
  notify: (message: string) => void
  turnOff: () => Promise<void>
}

const NOT_ALLOWED = 'FreeBulk is not allowed to add photos. Allow it in Settings.'
const COULD_NOT_SAVE = 'Could not save the photo.'

/** Asks for add-only access, saves, and says what happened. Never rejects. */
export async function saveWithFeedback(uri: string, deps: SaveDeps, successMessage = 'Saved to Photos'): Promise<boolean> {
  try {
    if (!(await deps.ensurePermission())) {
      deps.notify(named('PHOTO-SAVE', NOT_ALLOWED))
      return false
    }
    await deps.save(uri)
    deps.notify(successMessage)
    return true
  } catch (e) {
    deps.notify(named('PHOTO-SAVE', COULD_NOT_SAVE, e))
    return false
  }
}

/** Saves a fresh camera meal photo when the setting is on. Never prompts, never rejects. */
export async function autoSaveCapture(
  i: { autoSave: boolean; source: PhotoSource; mode: ScanMode; canSave: boolean; uri: string },
  deps: AutoSaveDeps,
): Promise<void> {
  if (!shouldAutoSave(i)) return
  try {
    if (!(await deps.hasPermission())) {
      deps.notify(named('PHOTO-SAVE', 'Save Scan Photos to Photos was turned off because FreeBulk is not allowed to add photos.'))
      // Said first, and a failed turnOff stays quiet, so nothing replaces that message; the next capture tries again.
      await deps.turnOff().catch(() => undefined)
      return
    }
    await deps.save(i.uri)
  } catch (e) {
    deps.notify(named('PHOTO-SAVE', COULD_NOT_SAVE, e))
  }
}

/** When the setting is on but add-only access was revoked in system Settings, turns it off so the toggle tells the truth. Never prompts, never rejects. */
export async function turnOffIfRevoked(
  i: { autoSave: boolean; canSave: boolean },
  deps: Pick<AutoSaveDeps, 'hasPermission' | 'turnOff'>,
): Promise<boolean> {
  if (!i.autoSave || !i.canSave) return false
  try {
    if (await deps.hasPermission()) return false
    await deps.turnOff()
    return true
  } catch {
    return false // a failed check or write leaves the toggle as is; the next focus tries again
  }
}
