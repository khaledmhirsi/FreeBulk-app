import { describe, expect, it } from 'vitest'
import { autoSaveCapture, saveWithFeedback, turnOffIfRevoked } from './gallery-core'

function fakes(o: { permission?: boolean; saveFails?: boolean } = {}) {
  const calls = { saved: [] as string[], notes: [] as string[], turnedOff: 0 }
  const save = async (uri: string) => {
    if (o.saveFails) throw new Error('disk full')
    calls.saved.push(uri)
  }
  const notify = (m: string) => void calls.notes.push(m)
  return {
    calls,
    save: {
      ensurePermission: async () => o.permission !== false,
      save,
      notify,
    },
    auto: {
      hasPermission: async () => o.permission !== false,
      save,
      notify,
      turnOff: async () => void calls.turnedOff++,
    },
  }
}

const meal = { autoSave: true, source: 'camera', mode: 'meal', canSave: true, uri: 'file:///a.jpg' } as const

describe('saveWithFeedback', () => {
  it('saves and says so', async () => {
    const f = fakes()
    expect(await saveWithFeedback('file:///a.jpg', f.save)).toBe(true)
    expect(f.calls.saved).toEqual(['file:///a.jpg'])
    expect(f.calls.notes).toEqual(['Saved to Photos'])
  })
  it('does not save without permission', async () => {
    const f = fakes({ permission: false })
    expect(await saveWithFeedback('file:///a.jpg', f.save)).toBe(false)
    expect(f.calls.saved).toEqual([])
    expect(f.calls.notes[0]).toContain('PHOTO-SAVE')
  })
  it('reports a failing save without rejecting', async () => {
    const f = fakes({ saveFails: true })
    expect(await saveWithFeedback('file:///a.jpg', f.save)).toBe(false)
    expect(f.calls.notes[0]).toContain('PHOTO-SAVE')
  })
})

describe('autoSaveCapture', () => {
  it('ignores gallery picks', async () => {
    const f = fakes()
    await autoSaveCapture({ ...meal, source: 'gallery' }, f.auto)
    expect(f.calls).toEqual({ saved: [], notes: [], turnedOff: 0 })
  })
  it('saves silently', async () => {
    const f = fakes()
    await autoSaveCapture(meal, f.auto)
    expect(f.calls.saved).toEqual(['file:///a.jpg'])
    expect(f.calls.notes).toEqual([])
  })
  it('notifies once when the save throws, without rejecting', async () => {
    const f = fakes({ saveFails: true })
    await autoSaveCapture(meal, f.auto)
    expect(f.calls.notes).toHaveLength(1)
    expect(f.calls.notes[0]).toContain('PHOTO-SAVE')
  })
  it('turns itself off when permission is gone', async () => {
    const f = fakes({ permission: false })
    await autoSaveCapture(meal, f.auto)
    expect(f.calls.turnedOff).toBe(1)
    expect(f.calls.saved).toEqual([])
    expect(f.calls.notes[0]).toContain('PHOTO-SAVE')
  })
  it('keeps the turned-off message when turning the setting off fails', async () => {
    const f = fakes({ permission: false })
    await autoSaveCapture(meal, { ...f.auto, turnOff: () => Promise.reject(new Error('db locked')) })
    expect(f.calls.notes).toHaveLength(1)
    expect(f.calls.notes[0]).toContain('was turned off')
  })
})

describe('turnOffIfRevoked', () => {
  const run = async (i: { autoSave: boolean; canSave: boolean }, o: { permission?: boolean; turnOffFails?: boolean } = {}) => {
    const f = fakes(o)
    let checked = 0
    const deps = {
      hasPermission: async () => (checked++, f.auto.hasPermission()),
      turnOff: o.turnOffFails ? () => Promise.reject(new Error('db locked')) : f.auto.turnOff,
    }
    return { off: await turnOffIfRevoked(i, deps), turnedOff: f.calls.turnedOff, checked }
  }
  it('turns the setting off when on and permission is gone', async () => {
    expect(await run({ autoSave: true, canSave: true }, { permission: false })).toEqual({ off: true, turnedOff: 1, checked: 1 })
  })
  it('leaves it on while permission is granted', async () => {
    expect(await run({ autoSave: true, canSave: true })).toEqual({ off: false, turnedOff: 0, checked: 1 })
  })
  it('does not check anything when the setting is already off or saving is unsupported', async () => {
    expect(await run({ autoSave: false, canSave: true }, { permission: false })).toEqual({ off: false, turnedOff: 0, checked: 0 })
    expect(await run({ autoSave: true, canSave: false }, { permission: false })).toEqual({ off: false, turnedOff: 0, checked: 0 })
  })
  it('never rejects when turning off fails', async () => {
    expect((await run({ autoSave: true, canSave: true }, { permission: false, turnOffFails: true })).off).toBe(false)
  })
})
