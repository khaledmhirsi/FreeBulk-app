/**
 * Text read on the device from a scan photo, made safe to send. No React Native imports.
 * OCR text is untrusted: capped here once, wrapped with dataBlock downstream, never logged or shown.
 */
export const OCR_MAX_LINES = 40
export const OCR_MAX_CHARS = 1500

const CONTROL = /[\u0000-\u001f\u007f-\u009f]/g

/** Strings only, control characters removed, trimmed, empties dropped, first 40 lines, at most 1,500 characters joined. */
export function capOcrLines(lines: readonly unknown[]): string[] {
  const out: string[] = []
  let used = 0
  for (const l of lines) {
    if (typeof l !== 'string') continue
    let line = l.replace(CONTROL, '').trim()
    if (!line) continue
    if (out.length >= OCR_MAX_LINES) break
    const room = OCR_MAX_CHARS - used - (out.length > 0 ? 1 : 0)
    if (room <= 0) break
    line = line.slice(0, room).trim()
    if (!line) break
    out.push(line)
    used += line.length + (out.length > 1 ? 1 : 0)
    if (line.length === room) break
  }
  return out
}

/** blocks[].lines[].text, else text split on newlines, else []. */
export function linesFromResult(result: unknown): string[] {
  if (result == null || typeof result !== 'object') return []
  const r = result as { blocks?: unknown; text?: unknown }
  if (Array.isArray(r.blocks)) {
    const lines = r.blocks.flatMap((b) =>
      Array.isArray((b as { lines?: unknown })?.lines)
        ? ((b as { lines: unknown[] }).lines.map((l) => (l as { text?: unknown })?.text).filter((t): t is string => typeof t === 'string'))
        : [],
    )
    if (lines.length) return lines
  }
  return typeof r.text === 'string' ? r.text.split(/\r?\n/) : []
}

/** The promise's value, or `fallback` once `ms` pass. Rejection is the caller's to handle. The timer is always cleared. */
export function withTimeout<T>(p: Promise<T>, ms: number, fallback: T): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const slow = new Promise<T>((resolve) => {
    timer = setTimeout(() => resolve(fallback), ms)
  })
  return Promise.race([p, slow]).finally(() => clearTimeout(timer))
}

/** Whether on-device text reading ran on the last scan. Never the text. */
export type OcrStatus =
  | { state: 'not-used' }
  | { state: 'unavailable' }
  | { state: 'failed' }
  | { state: 'timed-out' }
  | { state: 'no-text' }
  | { state: 'read'; lines: number }

export function ocrStatusText(s: OcrStatus): string {
  switch (s.state) {
    case 'not-used':
      return 'Not used yet'
    case 'unavailable':
      return 'Not available in this build'
    case 'failed':
      return 'Failed on the last scan'
    case 'timed-out':
      return 'Timed out on the last scan'
    case 'no-text':
      return 'Found no text in the last photo'
    case 'read':
      return `Working: read ${s.lines} ${s.lines === 1 ? 'line' : 'lines'} in the last photo`
  }
}

/** The library throws "doesn't seem to be linked" when its native module is missing from the build. */
export function ocrErrorStatus(e: unknown): OcrStatus {
  return /linked/i.test(e instanceof Error ? e.message : String(e)) ? { state: 'unavailable' } : { state: 'failed' }
}
