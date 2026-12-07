import { describe, expect, it } from 'vitest'
import { draftRow, interruptedScan, scanSequence } from './scan-seq-core'

describe('scanSequence', () => {
  it('only the latest scan is current', () => {
    const seq = scanSequence()
    const a = seq.begin()
    expect(seq.isCurrent(a)).toBe(true)
    const b = seq.begin()
    expect(seq.isCurrent(a)).toBe(false)
    expect(seq.isCurrent(b)).toBe(true)
  })

  it('a description knows whether a scan began while it ran', () => {
    const seq = scanSequence()
    seq.begin()
    const mark = seq.mark()
    expect(seq.beganSince(mark)).toBe(false)
    seq.begin()
    expect(seq.beganSince(mark)).toBe(true)
  })
})

describe('draftRow: what Home shows for a scan that is not logged', () => {
  const ready = { kind: 'ready', photoUri: 'a.jpg' } as unknown as Parameters<typeof draftRow>[0]
  it('spins only while a request for that photo is running', () => {
    expect(draftRow({ kind: 'analyzing', photoUri: 'a.jpg', stage: 'identifying' }, 'a.jpg', 'analyzing')).toBe('running')
    expect(draftRow({ kind: 'captured', photoUri: 'a.jpg' }, 'a.jpg', 'captured')).toBe('running')
  })

  it('a finished scan nobody logged is ready to review, not analysing', () => {
    expect(draftRow(ready, 'a.jpg', 'analyzing')).toBe('review')
  })

  it('a draft marked pending with no scan behind it is not finished: after a restart, a failure, or a newer scan', () => {
    for (const status of ['captured', 'analyzing', 'queued', 'failed', 'interrupted']) {
      expect(draftRow({ kind: 'idle' }, 'a.jpg', status)).toBe('not-finished')
      expect(draftRow({ kind: 'analyzing', photoUri: 'b.jpg', stage: 'identifying' }, 'a.jpg', status)).toBe('not-finished')
      expect(draftRow({ kind: 'failed', photoUri: 'a.jpg', code: 'X', message: 'm', canRetry: true }, 'a.jpg', status)).toBe('not-finished')
    }
    expect(draftRow({ kind: 'analyzing', photoUri: 'a.jpg', stage: 'identifying' }, null, 'analyzing')).toBe('not-finished')
  })

  it('a logged meal is not a draft', () => {
    expect(draftRow({ kind: 'idle' }, 'a.jpg', 'complete')).toBeNull()
    expect(draftRow({ kind: 'idle' }, null, 'manual')).toBeNull()
  })

  it('opening one names why: interrupted, or failed earlier', () => {
    expect(interruptedScan('a.jpg', 'interrupted')).toMatchObject({ kind: 'failed', code: 'SCAN-INTERRUPTED', canRetry: true, photoUri: 'a.jpg' })
    expect(interruptedScan('a.jpg', 'analyzing').code).toBe('SCAN-INTERRUPTED')
    expect(interruptedScan('a.jpg', 'failed').code).toBe('SCAN-EARLIER-FAILED')
    expect(interruptedScan(null, 'failed')).toMatchObject({ photoUri: '', canRetry: false })
  })
})
