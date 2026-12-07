import { describe, expect, it } from 'vitest'
import { permissionFrom, reminderNotice, resolvePermission, setRemindersCore } from './permission-core'

/** A stand-in for the notification module that records what was called. */
function fakeModule(status: string, afterPrompt = 'granted') {
  const calls: string[] = []
  return {
    calls,
    module: {
      get: async () => (calls.push('get'), { status }),
      request: async () => (calls.push('request'), { status: afterPrompt }),
    },
  }
}

describe('reminder permission', () => {
  it('Android 13+: "denied" with canAskAgain is a prompt that was never shown, so asking prompts', async () => {
    const calls: string[] = []
    const module = {
      get: async () => (calls.push('get'), { status: 'denied', canAskAgain: true }),
      request: async () => (calls.push('request'), { status: 'granted' }),
    }
    expect(await resolvePermission(module, false)).toBe('denied')
    expect(calls).toEqual(['get'])
    expect(await resolvePermission(module, true)).toBe('granted')
    expect(calls).toEqual(['get', 'get', 'request'])

    // Refused for good (canAskAgain false, as iOS always reports after an answer): no prompt.
    const refused = { get: async () => ({ status: 'denied', canAskAgain: false }), request: async () => ({ status: 'granted' }) }
    expect(await resolvePermission(refused, true)).toBe('denied')
  })

  it('maps the module status, and anything unknown is treated as not asked yet', () => {
    expect(permissionFrom('granted')).toBe('granted')
    expect(permissionFrom('denied')).toBe('denied')
    expect(permissionFrom('undetermined')).toBe('undetermined')
    expect(permissionFrom('something-new')).toBe('undetermined')
  })

  it('never prompts unless asked to: the planner path (launch, after a log) only reads', async () => {
    for (const status of ['undetermined', 'denied', 'granted']) {
      const m = fakeModule(status)
      expect(await resolvePermission(m.module, false)).toBe(status)
      expect(m.calls).toEqual(['get'])
    }
  })

  it('prompts only when asked AND never answered before', async () => {
    const fresh = fakeModule('undetermined', 'denied')
    expect(await resolvePermission(fresh.module, true)).toBe('denied')
    expect(fresh.calls).toEqual(['get', 'request'])

    // iOS shows the prompt once. Asking again after an answer must not try.
    for (const status of ['denied', 'granted']) {
      const answered = fakeModule(status)
      expect(await resolvePermission(answered.module, true)).toBe(status)
      expect(answered.calls).toEqual(['get'])
    }
  })

  it('reports unavailable when the module is missing (Android, Expo Go)', async () => {
    expect(await resolvePermission(null, true)).toBe('unavailable')
  })
})

describe('turning reminders on and off', () => {
  const run = async (on: boolean, answer: 'granted' | 'denied' = 'granted') => {
    const order: string[] = []
    const status = await setRemindersCore(on, {
      ask: async () => (order.push('ask'), answer),
      save: async (v) => void order.push(`save:${v}`),
    })
    return { order, status }
  }

  it('asks before saving when turned on: saving replans, and a plan made before the answer schedules nothing', async () => {
    expect(await run(true)).toEqual({ order: ['ask', 'save:true'], status: 'granted' })
  })

  it('keeps the choice when permission is denied, so the note can explain it', async () => {
    expect(await run(true, 'denied')).toEqual({ order: ['ask', 'save:true'], status: 'denied' })
  })

  it('never asks when turned off', async () => {
    expect(await run(false)).toEqual({ order: ['save:false'], status: null })
  })
})

describe('the note under the Reminders switch', () => {
  it('says nothing when reminders are off, working, or not checked yet', () => {
    expect(reminderNotice(false, 'denied')).toBeNull()
    expect(reminderNotice(true, 'granted')).toBeNull()
    expect(reminderNotice(true, null)).toBeNull()
  })

  it('explains a denied permission and offers iOS Settings', () => {
    const n = reminderNotice(true, 'denied')
    expect(n?.action).toBe('settings')
    expect(n?.text).toMatch(/iOS Settings/)
  })

  it('names Android Settings on Android', () => {
    expect(reminderNotice(true, 'denied', 'android')?.text).toMatch(/Android Settings/)
  })

  it('offers the prompt when it was never shown on this phone', () => {
    expect(reminderNotice(true, 'undetermined')?.action).toBe('ask')
  })

  it('says what to do when this build has no notifications, with no button that cannot work', () => {
    const n = reminderNotice(true, 'unavailable')
    expect(n?.action).toBeNull()
    expect(n?.text).toMatch(/development or release build/)
  })
})
