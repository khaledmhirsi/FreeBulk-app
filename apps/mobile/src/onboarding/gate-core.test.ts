import { describe, expect, it } from 'vitest'
import { gateTarget } from './gate-core'

describe('gateTarget', () => {
  it('fresh user deep-linked to onboarding/plan goes to /onboarding', () => {
    expect(gateTarget(false, ['onboarding', 'plan'])).toBe('/onboarding')
    expect(gateTarget(false, ['onboarding', 'goal'])).toBe('/onboarding')
  })
  it('keeps welcome, Restore from a Backup and Privacy reachable before setup', () => {
    expect(gateTarget(false, ['onboarding'])).toBeNull()
    expect(gateTarget(false, ['onboarding', 'index'])).toBeNull()
    expect(gateTarget(false, ['onboarding', 'restore'])).toBeNull()
    expect(gateTarget(false, ['privacy'])).toBeNull()
  })
  it('sends a fresh user who lands elsewhere to onboarding', () => {
    expect(gateTarget(false, ['(tabs)'])).toBe('/onboarding')
    expect(gateTarget(false, ['edit-goals'])).toBe('/onboarding')
  })
  it('sends a finished user away from onboarding and leaves the rest alone', () => {
    expect(gateTarget(true, ['onboarding', 'plan'])).toBe('/')
    expect(gateTarget(true, ['(tabs)'])).toBeNull()
  })
})
