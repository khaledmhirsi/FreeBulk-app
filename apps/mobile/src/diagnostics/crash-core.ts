import { errorLine, errorText } from './errors'

/**
 * A pop-up for the errors nothing else caught.
 *
 * In a release build an uncaught JS error closes the app without a word, and a
 * promise nobody caught does nothing at all: a button that silently does not
 * work. Both now show a named error (APP-CRASH, APP-ERROR, APP-PROMISE) with
 * the cause, so a screenshot says what broke.
 *
 * Pure, with the runtime's hooks passed in, so it runs in Node tests.
 */

type Handler = (error: unknown, isFatal?: boolean) => void

export interface CrashDeps {
  /** A development build already shows the red box; nothing is installed there. */
  dev: boolean
  show: (title: string, body: string) => void
  errorUtils?: { getGlobalHandler: () => Handler; setGlobalHandler: (h: Handler) => void }
  hermes?: {
    enablePromiseRejectionTracker?: (o: {
      allRejections: boolean
      onUnhandled: (id: number, rejection: unknown) => void
      onHandled: (id: number) => void
    }) => void
  }
}

export function installCrashAlerts({ dev, show, errorUtils, hermes }: CrashDeps): void {
  if (dev) return

  // One pop-up per distinct failure: a background job that fails every minute must not bury the app.
  const seen = new Set<string>()
  const report = (code: string, e: unknown) => {
    const line = errorLine(code, errorText(e))
    if (seen.has(line)) return
    seen.add(line)
    show('Something Broke', `${line}\n\nTake a screenshot of this so it can be fixed. If the app misbehaves after this, close it and open it again.`)
  }

  // Not passed on to the default handler: in release that one closes the app before the pop-up is read.
  errorUtils?.setGlobalHandler((e, isFatal) => report(isFatal ? 'APP-CRASH' : 'APP-ERROR', e))
  hermes?.enablePromiseRejectionTracker?.({
    allRejections: true,
    onUnhandled: (_id, rejection) => report('APP-PROMISE', rejection),
    onHandled: () => undefined,
  })
}
