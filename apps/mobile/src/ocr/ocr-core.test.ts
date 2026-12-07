import { describe, expect, it, vi } from 'vitest'
import { capOcrLines, linesFromResult, OCR_MAX_CHARS, OCR_MAX_LINES, ocrErrorStatus, ocrStatusText, withTimeout } from './ocr-core'

describe('capOcrLines', () => {
  it('caps 500 lines at 40 and 10,000 characters at 1,500', () => {
    const many = Array.from({ length: 500 }, (_, i) => `line ${i}`)
    expect(capOcrLines(many)).toHaveLength(OCR_MAX_LINES)

    const long = Array.from({ length: 20 }, () => 'x'.repeat(500))
    const out = capOcrLines(long)
    expect(out.join('\n').length).toBeLessThanOrEqual(OCR_MAX_CHARS)
    expect(out.length).toBeGreaterThan(1)
    // The line that crosses the limit is cut to fit, not dropped.
    expect(out[out.length - 1]!.length).toBeLessThan(500)
  })

  it('drops control characters, empty lines and non-strings', () => {
    const out = capOcrLines(['  Protein\u0000 24 g\u001b ', '', '   ', 42, null, { text: 'x' }, '\u0007', 'Net wt 500 g\r'])
    expect(out).toEqual(['Protein 24 g', 'Net wt 500 g'])
  })
})

describe('linesFromResult', () => {
  it('reads blocks and lines, falls back to text, and gives [] for anything else', () => {
    const blocks = { blocks: [{ lines: [{ text: 'A' }, { text: 'B' }] }, { lines: [{ text: 'C' }] }] }
    expect(linesFromResult(blocks)).toEqual(['A', 'B', 'C'])
    expect(linesFromResult({ text: 'one\ntwo\r\nthree' })).toEqual(['one', 'two', 'three'])
    expect(linesFromResult({ blocks: [], text: 'fallback' })).toEqual(['fallback'])
    for (const bad of [null, undefined, 7, 'str', [], {}, { blocks: 'x' }, { text: 5 }]) {
      expect(linesFromResult(bad)).toEqual([])
    }
  })
})

describe('withTimeout', () => {
  it('resolves the value when the promise is fast, and clears the timer', async () => {
    vi.useFakeTimers()
    try {
      await expect(withTimeout(Promise.resolve(['a']), 5_000, [])).resolves.toEqual(['a'])
      expect(vi.getTimerCount()).toBe(0)
    } finally {
      vi.useRealTimers()
    }
  })

  it('resolves the fallback when the promise is slower than the limit', async () => {
    vi.useFakeTimers()
    try {
      const never = new Promise<string[]>(() => {})
      const p = withTimeout(never, 5_000, [])
      await vi.advanceTimersByTimeAsync(5_000)
      await expect(p).resolves.toEqual([])
    } finally {
      vi.useRealTimers()
    }
  })
})

describe('ocrStatusText', () => {
  it('names every state for the Support screen', () => {
    expect(ocrStatusText({ state: 'not-used' })).toBe('Not used yet')
    expect(ocrStatusText({ state: 'unavailable' })).toBe('Not available in this build')
    expect(ocrStatusText({ state: 'failed' })).toBe('Failed on the last scan')
    expect(ocrStatusText({ state: 'timed-out' })).toBe('Timed out on the last scan')
    expect(ocrStatusText({ state: 'no-text' })).toBe('Found no text in the last photo')
    expect(ocrStatusText({ state: 'read', lines: 12 })).toBe('Working: read 12 lines in the last photo')
    expect(ocrStatusText({ state: 'read', lines: 1 })).toBe('Working: read 1 line in the last photo')
  })
})

describe('ocrErrorStatus', () => {
  it('a missing native module is unavailable; any other rejection failed', () => {
    expect(ocrErrorStatus(new Error("The package 'rn-mlkit-ocr' doesn't seem to be linked. Make sure:"))).toEqual({ state: 'unavailable' })
    expect(ocrErrorStatus(new Error('Image could not be decoded'))).toEqual({ state: 'failed' })
    expect(ocrErrorStatus('nope')).toEqual({ state: 'failed' })
  })
})
