/** The device side of saving to the gallery: expo-media-library, add-only. Rules and messages live in gallery-core.ts. */
import { getPermissionsAsync, requestPermissionsAsync, saveToLibraryAsync } from 'expo-media-library/legacy'
import { Platform } from 'react-native'
import { loadPreferences, setPreference } from '../data/repo'
import { showUndo } from '../ui/UndoBar'
import { autoSaveCapture, saveWithFeedback, turnOffIfRevoked } from './gallery-core'
import { canSaveToGallery, type PhotoSource, type ScanMode } from './photo-rules'

export const CAN_SAVE = canSaveToGallery(Platform.OS, Platform.Version)

/** Add-only: never asks to read the library. */
export async function ensureSavePermission(): Promise<boolean> {
  return (await requestPermissionsAsync(true, ['photo'])).status === 'granted'
}

/** Status read only, never a prompt. */
export const hasSavePermission = async (): Promise<boolean> => (await getPermissionsAsync(true, ['photo'])).status === 'granted'

/** Profile calls this on focus; `turnOff` is the screen's own preference setter so the toggle updates. */
export const turnOffAutoSaveIfRevoked = (autoSave: boolean, turnOff: () => Promise<void>) =>
  turnOffIfRevoked({ autoSave, canSave: CAN_SAVE }, { hasPermission: hasSavePermission, turnOff })

export function savePhoto(uri: string, successMessage?: string): Promise<boolean> {
  return saveWithFeedback(uri, { ensurePermission: ensureSavePermission, save: saveToLibraryAsync, notify: (m) => showUndo(m) }, successMessage)
}

export async function autoSave(source: PhotoSource, mode: ScanMode, uri: string): Promise<void> {
  try {
    const prefs = await loadPreferences()
    await autoSaveCapture(
      { autoSave: prefs.autoSavePhotos, source, mode, canSave: CAN_SAVE, uri },
      {
        hasPermission: hasSavePermission,
        save: saveToLibraryAsync,
        notify: (m) => showUndo(m),
        turnOff: () => setPreference('autoSavePhotos', false),
      },
    )
  } catch {
    // Best effort: a preference read failure must never touch the scan.
  }
}
