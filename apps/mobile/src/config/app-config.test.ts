import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import config from '../../app.config'

const prefixed = (names: string[]) => names.map((n) => `android.permission.${n}`)
const PHOTO_READ = prefixed([
  'READ_MEDIA_IMAGES',
  'READ_MEDIA_VIDEO',
  'READ_MEDIA_AUDIO',
  'READ_MEDIA_VISUAL_USER_SELECTED',
  'READ_EXTERNAL_STORAGE',
  'WRITE_EXTERNAL_STORAGE',
])

const plugin = (name: string) => {
  const entry = (config.plugins ?? []).find((p) => (Array.isArray(p) ? p[0] : p) === name)
  return Array.isArray(entry) ? (entry[1] as Record<string, unknown>) : undefined
}

describe('app config photo access', () => {
  it('declares both photo library usage strings', () => {
    const plist = config.ios?.infoPlist ?? {}
    expect(plist.NSPhotoLibraryUsageDescription).toMatch(/\S/)
    expect(plist.NSPhotoLibraryAddUsageDescription).toMatch(/\S/)
  })

  it('keeps every photo-read permission blocked and never requested', () => {
    const blocked = config.android?.blockedPermissions ?? []
    const requested = config.android?.permissions ?? []
    for (const p of PHOTO_READ) {
      expect(blocked).toContain(p)
      expect(requested).not.toContain(p)
    }
  })

  it('blocks every launcher badge permission but keeps what reminders need', () => {
    const blocked = config.android?.blockedPermissions ?? []
    const badge = ['com.sec.android.provider.badge.permission.WRITE', 'com.htc.launcher.permission.UPDATE_SHORTCUT', 'com.sonyericsson.home.permission.BROADCAST_BADGE', 'com.sonymobile.home.permission.PROVIDER_INSERT_BADGE', 'com.anddoes.launcher.permission.UPDATE_COUNT', 'com.majeur.launcher.permission.UPDATE_BADGE', 'com.huawei.android.launcher.permission.CHANGE_BADGE', 'com.huawei.android.launcher.permission.WRITE_SETTINGS', 'android.permission.READ_APP_BADGE', 'com.oppo.launcher.permission.WRITE_SETTINGS', 'me.everything.badger.permission.BADGE_COUNT_WRITE']
    for (const p of badge) expect(blocked).toContain(p)
    expect(blocked).not.toContain('android.permission.POST_NOTIFICATIONS')
    expect(blocked).not.toContain('android.permission.RECEIVE_BOOT_COMPLETED')
  })

  it('keeps the camera permission', () => {
    expect(config.android?.permissions).toContain('android.permission.CAMERA')
    expect(config.android?.blockedPermissions).not.toContain('android.permission.CAMERA')
  })

  it('configures the picker without touching camera or microphone strings', () => {
    const picker = plugin('expo-image-picker')
    expect(picker).toBeDefined()
    expect(picker?.microphonePermission).toBe(false)
    expect(typeof picker?.cameraPermission).toBe('string')
    expect(picker?.cameraPermission).toBe(plugin('expo-camera')?.cameraPermission)
    expect(plugin('expo-media-library')).toBeDefined()
  })

  it('autolinks the picker', () => {
    const pkg = readFileSync(resolve(__dirname, '../../package.json'), 'utf8')
    const exclude = JSON.parse(pkg).expo?.autolinking
    expect(JSON.stringify(exclude ?? {})).not.toContain('expo-image-picker')
  })
})
