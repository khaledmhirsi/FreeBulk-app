import type { ScanPhase } from './store'

/**
 * Which scan owns the screen. Each scan, fix or description takes a new
 * number when it starts, and writes the phase only while its number is the
 * latest: a scan the user left, or one a newer scan replaced, finishes
 * silently instead of replacing what the user is looking at.
 */
export function scanSequence() {
  let latest = 0
  return {
    begin: () => ++latest,
    isCurrent: (n: number) => n === latest,
    /** For work that takes the screen only at its end (a description): the number now. */
    mark: () => latest,
    beganSince: (mark: number) => latest !== mark,
  }
}


/** The draft statuses: a scan that is not logged. 'interrupted' is a draft the app found pending at start. */
const OPEN_DRAFT = new Set(['captured', 'analyzing', 'queued', 'failed', 'interrupted'])
export const isOpenDraft = (status: string): boolean => OPEN_DRAFT.has(status)

export type DraftRow = 'running' | 'review' | 'not-finished'

/**
 * What a day's list shows for a scan that is not logged, or null for a logged meal. The stored
 * status alone cannot say a request is running (it outlives a failure, a newer scan and the
 * process), so the spinner follows the scan in memory: no spinner without a running request.
 */
export function draftRow(phase: ScanPhase, photoUri: string | null, status: string): DraftRow | null {
  if (!isOpenDraft(status)) return null
  if (photoUri && 'photoUri' in phase && phase.photoUri === photoUri) {
    if (phase.kind === 'captured' || phase.kind === 'analyzing') return 'running'
    if (phase.kind === 'ready') return 'review'
  }
  return 'not-finished'
}

/** The failed screen for a not-finished draft opened from a day's list: Try Again, Log Manually or Discard. */
export function interruptedScan(photoUri: string | null, status: string): Extract<ScanPhase, { kind: 'failed' }> {
  // A failed draft does not keep its first failure's name. Try Again raises a fresh, named one.
  const failedEarlier = status === 'failed'
  return {
    kind: 'failed',
    photoUri: photoUri ?? '',
    code: failedEarlier ? 'SCAN-EARLIER-FAILED' : 'SCAN-INTERRUPTED',
    message: failedEarlier ? 'Could not complete this scan.' : 'This scan was interrupted before it finished. Nothing was logged.',
    canRetry: !!photoUri,
    mode: 'meal',
  }
}
