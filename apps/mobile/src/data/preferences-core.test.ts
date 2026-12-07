import { beforeEach, describe, expect, it } from 'vitest'
import { migrate, type DbAdapter } from '@nutai/db-adapter'
import { openMemoryDb } from '@nutai/db-adapter/node'
import { loadPreferencesCore, setPreferenceCore } from './preferences-core'

let db: DbAdapter
beforeEach(async () => {
  db = openMemoryDb()
  await migrate(db, new Date(2026, 9, 16, 12, 30).getTime())
})

describe('autoSavePhotos', () => {
  it('defaults to false', async () => {
    expect((await loadPreferencesCore(db)).autoSavePhotos).toBe(false)
  })
  it('round-trips through the photos.autoSave settings row', async () => {
    await setPreferenceCore(db, 'autoSavePhotos', true)
    expect((await loadPreferencesCore(db)).autoSavePhotos).toBe(true)
    expect((await db.get<{ value: string }>(`SELECT value FROM settings WHERE key = 'photos.autoSave'`))?.value).toBe('true')
  })
})

describe('celebratedOn', () => {
  it('defaults to an empty string', async () => {
    expect((await loadPreferencesCore(db)).celebratedOn).toBe('')
  })
  it('round-trips through the celebration.lastDate settings row', async () => {
    await setPreferenceCore(db, 'celebratedOn', '2026-12-06')
    expect((await loadPreferencesCore(db)).celebratedOn).toBe('2026-12-06')
    expect((await db.get<{ value: string }>(`SELECT value FROM settings WHERE key = 'celebration.lastDate'`))?.value).toBe('2026-12-06')
  })
})
