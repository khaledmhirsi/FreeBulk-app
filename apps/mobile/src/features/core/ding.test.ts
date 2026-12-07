import { describe, expect, it, vi } from 'vitest'

let loads = 0
vi.mock('expo-audio', () => {
  loads++
  throw new Error('Cannot find native module ExpoAudio')
})

describe('playDing', () => {
  it('stays quiet on a build without expo-audio, and stops trying after the first failure', async () => {
    const { playDing } = await import('./ding')
    expect(() => playDing()).not.toThrow()
    await vi.waitFor(() => expect(loads).toBe(1))
    expect(() => playDing()).not.toThrow()
    // Long enough for a second load to have started, had there been one.
    await new Promise((r) => setTimeout(r, 50))
    expect(loads).toBe(1)
  })
})
