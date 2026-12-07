import type { ProviderId } from '@nutai/prompt'
import type { ValidationResult } from './pathA/validate'

/**
 * Key handling with no React Native imports, tested under Node.
 * Nothing here logs, throws or returns any part of a key.
 */

/** A pasted key as the provider expects it: no whitespace anywhere, no quotes copied from a .env or a chat. */
export function normalizeKey(pasted: string): string {
  return pasted.replace(/\s+/g, '').replace(/^["'“”‘’`]+|["'“”‘’`]+$/g, '')
}

/** Header values must be printable ASCII. Anything else makes fetch throw, which must not read as "offline". */
export const isHeaderSafe = (key: string): boolean => /^[\x21-\x7e]+$/.test(key)

/**
 * What a provider's error body says about the account, whatever the HTTP status: Gemini answers a
 * bad key with 400, OpenAI answers an empty balance with 429, Anthropic answers a low balance with 400.
 */
export function failureInBody(body: string): 'key-invalid' | 'quota-exhausted' | null {
  if (/API_KEY_INVALID|API key not valid/i.test(body)) return 'key-invalid'
  if (/insufficient_quota|credit balance/i.test(body)) return 'quota-exhausted'
  return null
}

/**
 * Validate against each model in turn and keep the first that passes. A key whose account cannot use
 * the first model (retired, gated) is still a working key; any other failure stops at once.
 */
export async function validateWithModelFallback(
  models: readonly { id: string }[],
  validate: (modelId: string) => Promise<ValidationResult>,
): Promise<ValidationResult> {
  let first: ValidationResult | undefined
  for (const m of models) {
    const res = await validate(m.id)
    if (res.ok || res.error.kind !== 'model-unavailable') return res
    first ??= res
  }
  return first!
}

/** Runs the save after a key verified; a Keychain or settings failure becomes a message, not a silent rejection. */
export async function saveVerified(save: () => Promise<unknown>): Promise<{ ok: true } | { ok: false; error: string }> {
  try {
    await save()
    return { ok: true }
  } catch {
    return { ok: false, error: 'The key works but could not be saved on this phone. Try again.' }
  }
}

/** The provider to make active once `removed` loses its key: another that still has one, else none. */
export function activeAfterRemove(saved: readonly ProviderId[], removed: ProviderId): ProviderId | 'none' {
  return saved.find((p) => p !== removed) ?? 'none'
}
