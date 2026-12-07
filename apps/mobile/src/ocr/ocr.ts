import { capOcrLines, linesFromResult, ocrErrorStatus, withTimeout, type OcrStatus } from './ocr-core'

// Diagnostics for the Support screen: whether text reading ran, never the text.
// If 17f8c90 is reverted, keep this status and lastOcrStatus(); the stub then sets { state: 'unavailable' }.
let status: OcrStatus = { state: 'not-used' }
export function lastOcrStatus(): OcrStatus {
  return status
}

// OCR shares a Promise.all with image preparation, so a native hang would freeze every scan.
const OCR_TIMEOUT_MS = 5_000
const TIMED_OUT = Symbol('timed-out')

/** The only file that imports the OCR library. Never throws; the caller treats [] as "no text". */
export async function recognizeText(uri: string): Promise<string[]> {
  const mod = await import('rn-mlkit-ocr').catch(() => null)
  if (!mod) {
    status = { state: 'unavailable' }
    return []
  }
  try {
    const result = await withTimeout<unknown>(mod.recognizeText(uri, 'latin'), OCR_TIMEOUT_MS, TIMED_OUT)
    const lines = result === TIMED_OUT ? [] : capOcrLines(linesFromResult(result))
    status = result === TIMED_OUT ? { state: 'timed-out' } : lines.length ? { state: 'read', lines: lines.length } : { state: 'no-text' }
    return lines
  } catch (e) {
    // A missing native module is 'unavailable'; any other rejection is 'failed'.
    status = ocrErrorStatus(e)
    return []
  }
}
