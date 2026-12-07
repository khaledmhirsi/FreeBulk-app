import { describe, expect, it } from 'vitest'
import { installCrashAlerts } from './crash-core'

type Handler = (error: unknown, isFatal?: boolean) => void

function rig(dev = false) {
  const shown: Array<{ title: string; body: string }> = []
  const passedOn: unknown[] = []
  let handler: Handler = (e) => passedOn.push(e)
  let onUnhandled: ((id: number, rejection: unknown) => void) | undefined
  installCrashAlerts({
    dev,
    show: (title, body) => shown.push({ title, body }),
    errorUtils: { getGlobalHandler: () => handler, setGlobalHandler: (h) => (handler = h) },
    hermes: { enablePromiseRejectionTracker: (o) => (onUnhandled = o.onUnhandled) },
  })
  return { shown, passedOn, crash: (e: unknown, fatal?: boolean) => handler(e, fatal), reject: (e: unknown) => onUnhandled?.(1, e), tracked: () => !!onUnhandled }
}

describe('installCrashAlerts', () => {
  it('names a fatal JS error on screen instead of letting the app close silently', () => {
    const r = rig()
    r.crash(new TypeError('undefined is not a function'), true)
    expect(r.shown).toHaveLength(1)
    expect(r.shown[0]!.body).toContain('Error APP-CRASH: TypeError: undefined is not a function')
    expect(r.passedOn).toHaveLength(0)
  })

  it('names a non-fatal error and a promise nobody caught differently', () => {
    const r = rig()
    r.crash(new Error('soft'), false)
    r.reject(new Error('database is locked'))
    expect(r.shown.map((s) => s.body.split('\n')[0])).toEqual(['Error APP-ERROR: soft', 'Error APP-PROMISE: database is locked'])
  })

  it('shows the same failure once, not on every repeat', () => {
    const r = rig()
    r.reject(new Error('sync failed'))
    r.reject(new Error('sync failed'))
    r.reject(new Error('another'))
    expect(r.shown).toHaveLength(2)
  })

  it('stays out of the way in development, where the red box already shows the error', () => {
    const r = rig(true)
    r.crash(new Error('dev'), true)
    expect(r.shown).toHaveLength(0)
    expect(r.passedOn).toHaveLength(1)
    expect(r.tracked()).toBe(false)
  })

  it('does not throw when the runtime has neither hook', () => {
    expect(() => installCrashAlerts({ dev: false, show: () => undefined })).not.toThrow()
  })
})
