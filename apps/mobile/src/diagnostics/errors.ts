/**
 * Named errors.
 *
 * Every failure the app shows carries the NAME of the place it came from
 * ("WEIGHT-SAVE", "SCAN-HTTP-400") and, when there is one, the cause the phone
 * raised. A screenshot of the failure is then enough to find the line: grep the
 * name. Names are literals at the failure site on purpose, never computed.
 *
 * Pure: no React Native import, so it runs in Node tests.
 */

/** Provider API keys, in case a provider echoes one back in an error body. */
const KEY = /\b(?:sk-[\w-]{8,}|AIza[\w-]{8,})/g

/** The cause on one line: "TypeError: x is not a function". Never a stack, never a key. */
export function errorText(e: unknown): string {
  if (e == null) return ''
  const o = e as { name?: unknown; message?: unknown }
  const message = typeof e === 'string' ? e : typeof o.message === 'string' ? o.message : String(e)
  const name = typeof o.name === 'string' && o.name !== 'Error' ? `${o.name}: ` : ''
  return `${name}${message}`.replace(/\s+/g, ' ').trim().replace(KEY, '[key]').slice(0, 160)
}

/** The line a failure screen shows under its copy: "Error SCAN-HTTP-400: image exceeds 5 MB". */
export function errorLine(code: string, detail?: string | null): string {
  return `Error ${code}${detail ? `: ${detail}` : ''}`
}

/** Screen copy, then the failure's name and cause: "Couldn’t save. (Error WEIGHT-SAVE: database is locked)". */
export function named(code: string, message: string, e?: unknown): string {
  return `${message} (${errorLine(code, errorText(e))})`
}
