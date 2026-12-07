import { describe, expect, it } from 'vitest'
import { iosBeforeGlass, minTapTarget } from './platform-core'

describe('minTapTarget', () => {
  it('is 48 on Android and 44 on iOS', () => {
    expect(minTapTarget('android')).toBe(48)
    expect(minTapTarget('ios')).toBe(44)
  })
})

describe('iosBeforeGlass', () => {
  it('is true for iOS 18 and older', () => {
    expect(iosBeforeGlass('ios', '18.5')).toBe(true)
    expect(iosBeforeGlass('ios', '16.4')).toBe(true)
  })
  it('is false from iOS 26', () => {
    expect(iosBeforeGlass('ios', '26.0')).toBe(false)
    expect(iosBeforeGlass('ios', '27.1')).toBe(false)
  })
  it('is false on Android, whatever its API level', () => {
    expect(iosBeforeGlass('android', 24)).toBe(false)
  })
  it('is false when the version is unknown', () => {
    expect(iosBeforeGlass('ios', undefined)).toBe(false)
  })
})
