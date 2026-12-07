import { describe, expect, it } from 'vitest'
import { canSaveToGallery, isMealPhotoEngine, photoActions, shouldAutoSave } from './photo-rules'

describe('canSaveToGallery', () => {
  it('is true on iOS', () => expect(canSaveToGallery('ios', '18.0')).toBe(true))
  it('is true on Android 33 and up', () => {
    expect(canSaveToGallery('android', 33)).toBe(true)
    expect(canSaveToGallery('android', '34')).toBe(true)
  })
  it('is false on Android 32 and below, string or number', () => {
    expect(canSaveToGallery('android', 32)).toBe(false)
    expect(canSaveToGallery('android', '28')).toBe(false)
  })
  it('is false on web and on a non-numeric Android version', () => {
    expect(canSaveToGallery('web', 1)).toBe(false)
    expect(canSaveToGallery('android', 'x')).toBe(false)
  })
})

describe('shouldAutoSave', () => {
  const on = { autoSave: true, source: 'camera', mode: 'meal', canSave: true } as const
  it('is true only when every condition holds', () => expect(shouldAutoSave(on)).toBe(true))
  it('is false when the setting is off', () => expect(shouldAutoSave({ ...on, autoSave: false })).toBe(false))
  it('is false for gallery photos', () => expect(shouldAutoSave({ ...on, source: 'gallery' })).toBe(false))
  it('is false for labels', () => {
    expect(shouldAutoSave({ ...on, mode: 'label' })).toBe(false)
  })
  it('is false when the device cannot save', () => expect(shouldAutoSave({ ...on, canSave: false })).toBe(false))
})

describe('photoActions', () => {
  const base = { photoUri: 'file:///a.jpg', fileExists: true, isMealPhoto: true, autoSave: false, canSave: true }
  it('offers share and save', () => expect(photoActions(base)).toEqual({ share: true, save: true }))
  it('hides save when auto-save is on', () => expect(photoActions({ ...base, autoSave: true })).toEqual({ share: true, save: false }))
  it('hides save when the device cannot save', () => expect(photoActions({ ...base, canSave: false })).toEqual({ share: true, save: false }))
  it('hides both when the file is missing', () => expect(photoActions({ ...base, fileExists: false })).toEqual({ share: false, save: false }))
  it('hides both without a photo uri', () => expect(photoActions({ ...base, photoUri: null })).toEqual({ share: false, save: false }))
  it('hides both for label photos', () => expect(photoActions({ ...base, isMealPhoto: false })).toEqual({ share: false, save: false }))
})

describe('isMealPhotoEngine', () => {
  it('is true for a logged meal photo scan (logging stores the pipeline engine id)', () =>
    expect(isMealPhotoEngine('nutai-pipeline-v1')).toBe(true))
  it('is false for label scans', () => {
    expect(isMealPhotoEngine('label-scan')).toBe(false)
    expect(isMealPhotoEngine('receipt-scan')).toBe(false)
  })
  it('is false for barcode, described, saved and quick-add meals', () => {
    for (const id of ['barcode-local', 'barcode-web', 'describe-ai', 'describe-offline', 'saved-meal', 'quick-add'])
      expect(isMealPhotoEngine(id)).toBe(false)
  })
  it('is false for null', () => expect(isMealPhotoEngine(null)).toBe(false))
})
