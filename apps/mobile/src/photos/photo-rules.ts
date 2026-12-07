/** Pure rules for saving and sharing meal photos. No React Native or Expo imports. */

export type PhotoSource = 'camera' | 'gallery'
export type ScanMode = 'meal' | 'label'

/** iOS always. Android only from API 33: below that the media library needs WRITE_EXTERNAL_STORAGE, which this app blocks. */
export function canSaveToGallery(os: string, version: number | string): boolean {
  if (os === 'ios') return true
  if (os === 'android') return Number(version) >= 33
  return false
}

export function shouldAutoSave(i: { autoSave: boolean; source: PhotoSource; mode: ScanMode; canSave: boolean }): boolean {
  return i.autoSave && i.source === 'camera' && i.mode === 'meal' && i.canSave
}

export function photoActions(i: {
  photoUri: string | null
  fileExists: boolean
  isMealPhoto: boolean
  autoSave: boolean
  canSave: boolean
}): { share: boolean; save: boolean } {
  if (!i.photoUri || !i.fileExists || !i.isMealPhoto) return { share: false, save: false }
  return { share: true, save: i.canSave && !i.autoSave }
}

/**
 * A logged meal that came from a meal photo. Logging replaces the draft's 'photo-scan' with the
 * pipeline's engine id; labels keep 'label-scan' (a logged receipt meal keeps 'receipt-scan').
 */
export function isMealPhotoEngine(engineId: string | null): boolean {
  return engineId === 'nutai-pipeline-v1'
}
