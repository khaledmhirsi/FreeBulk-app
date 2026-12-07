import { ANTHROPIC_OAUTH_BETA, openRouterHeaders, type ProviderId } from '@nutai/prompt'
import type { Credential, ScanFailure } from './client'
import { failureInBody, isHeaderSafe } from '../credential-core'

/**
 * Credential validation.
 *
 * THE BUG THIS FILE REPLACES: the first version validated by sending the real
 * scan request with an empty image list and a placeholder `{ type: 'object' }`
 * schema. That fails for structural reasons before authentication is ever
 * considered — OpenAI's strict mode requires `additionalProperties: false` plus
 * an explicit `required` array, Gemini rejects an empty response schema, and
 * Anthropic's structured-output mode wants a real schema too. Every provider
 * returned 400, which got reported as "your key was rejected". Valid keys failed.
 *
 * For OpenAI and Google the probe is the MODEL RETRIEVE endpoint: free,
 * non-billing, and answers both questions that matter in one call — does this
 * credential authenticate, and does this account actually have this model.
 *
 * Anthropic needs more care, because it accepts two credential shapes and they
 * probe DIFFERENT endpoints:
 *
 *   - console API key       -> `x-api-key` against GET /v1/models/{id} (free)
 *   - `claude setup-token`  -> `Authorization: Bearer` + the OAuth beta header
 *                              against a 1-token POST /v1/messages
 *
 * The bearer probe deliberately uses /v1/messages — the endpoint scans actually
 * hit — because a setup-token's scopes are for inference, and whether some OTHER
 * endpoint accepts them is exactly the kind of guess that produced the last bug.
 * A pass here means the scan request will authenticate, full stop. Cost is one
 * output token, drawn from the subscription for setup-tokens.
 *
 * Both shapes are tried in either order (wrong-tab pastes are the most common
 * mistake), and EVERY attempt's status+body lands in `detail` — an earlier
 * version kept only the last attempt, which hid the bearer failure behind the
 * x-api-key fallback's 401 and made the real problem invisible in the UI.
 */

export interface ValidationOk {
  ok: true
  /** Which header shape the provider actually accepted. */
  usedShape: 'x-api-key' | 'bearer' | 'query-param'
  modelId: string
}

export interface ValidationErr {
  ok: false
  error: ScanFailure
  /** Raw status and body snippet. Surfaced in the UI so failures are diagnosable. */
  detail: string
}

export type ValidationResult = ValidationOk | ValidationErr

const ANTHROPIC_VERSION = '2023-06-01'

function classify(status: number, body: string): ScanFailure {
  const inBody = failureInBody(body)
  if (status === 401 || status === 403 || inBody === 'key-invalid') {
    return { kind: 'key-invalid', message: 'The provider rejected this credential.', retryable: false, code: `KEYCHECK-HTTP-${status}`, httpStatus: status }
  }
  if (status === 402 || inBody === 'quota-exhausted') {
    return { kind: 'quota-exhausted', message: 'The account has no credit.', retryable: false, code: `KEYCHECK-HTTP-${status}`, httpStatus: status }
  }
  if (status === 404) {
    return { kind: 'model-unavailable', message: 'That model is not available on this account.', retryable: false, code: `KEYCHECK-HTTP-${status}`, httpStatus: status }
  }
  if (status === 429) {
    return { kind: 'error-retryable', message: 'Rate limited. Try again shortly.', retryable: true, code: `KEYCHECK-HTTP-${status}`, httpStatus: status }
  }
  if (status >= 500) {
    return { kind: 'error-retryable', message: 'The provider had a server error.', retryable: true, code: `KEYCHECK-HTTP-${status}`, httpStatus: status }
  }
  return {
    kind: 'error-retryable',
    message: `Unexpected ${status} from the provider.`,
    retryable: true,
    code: `KEYCHECK-HTTP-${status}`,
    httpStatus: status,
  }
}

async function attempt(
  url: string,
  headers: Record<string, string>,
  fetchImpl: typeof fetch,
  timeoutMs: number,
  postBody?: unknown,
): Promise<{ status: number; body: string } | { aborted: true } | { offline: true }> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    const res = await fetchImpl(url, {
      method: postBody === undefined ? 'GET' : 'POST',
      headers,
      body: postBody === undefined ? undefined : JSON.stringify(postBody),
      signal: controller.signal,
    })
    const body = await res.text()
    return { status: res.status, body: body.slice(0, 400) }
  } catch (e) {
    if ((e as Error)?.name === 'AbortError') return { aborted: true }
    return { offline: true }
  } finally {
    clearTimeout(timer)
  }
}

export async function validateCredential(
  provider: ProviderId,
  model: string,
  credential: Credential,
  fetchImpl: typeof fetch = fetch,
  timeoutMs = 15_000,
): Promise<ValidationResult> {
  // A key fetch cannot send as a header would throw and read as "offline". Say what is wrong, without echoing the key.
  if (!isHeaderSafe(credential.value)) {
    return {
      ok: false,
      error: { kind: 'bad-request', code: 'KEYCHECK-BAD-KEY', message: 'The key has a character that no key contains, such as a space, a line break or a symbol.', retryable: false },
      detail: 'Nothing was sent to the provider.',
    }
  }
  // ---- Anthropic: two shapes, each probing the endpoint it would really use --
  if (provider === 'anthropic') {
    // Each shape probes differently. x-api-key: free GET on the model-retrieve
    // endpoint. bearer: a 1-token POST to /v1/messages, because that is the
    // endpoint scans use and the only one a setup-token is guaranteed scoped for.
    const probes: Record<'x-api-key' | 'bearer', () => ReturnType<typeof attempt>> = {
      'x-api-key': () =>
        attempt(
          `https://api.anthropic.com/v1/models/${encodeURIComponent(model)}`,
          { 'x-api-key': credential.value, 'anthropic-version': ANTHROPIC_VERSION },
          fetchImpl,
          timeoutMs,
        ),
      bearer: () =>
        attempt(
          'https://api.anthropic.com/v1/messages',
          {
            authorization: `Bearer ${credential.value}`,
            'anthropic-version': ANTHROPIC_VERSION,
            'anthropic-beta': ANTHROPIC_OAUTH_BETA,
            'content-type': 'application/json',
          },
          fetchImpl,
          timeoutMs,
          { model, max_tokens: 1, messages: [{ role: 'user', content: 'ok' }] },
        ),
    }

    // A credential pasted into the wrong tab is the single most common mistake
    // here, so the other shape is always tried before blaming the user.
    const order: Array<'x-api-key' | 'bearer'> =
      credential.kind === 'oauth' ? ['bearer', 'x-api-key'] : ['x-api-key', 'bearer']

    const details: string[] = []
    for (const shape of order) {
      const r = await probes[shape]()
      if ('offline' in r) {
        return {
          ok: false,
          error: { kind: 'offline', code: 'KEYCHECK-OFFLINE', message: 'No connection to Anthropic.', retryable: true },
          detail: 'Network request failed before reaching the provider.',
        }
      }
      if ('aborted' in r) {
        return {
          ok: false,
          error: { kind: 'timeout-ambiguous', code: 'KEYCHECK-TIMEOUT', message: 'The check timed out.', retryable: false },
          detail: `No response within ${timeoutMs / 1000}s.`,
        }
      }
      if (r.status >= 200 && r.status < 300) return { ok: true, usedShape: shape, modelId: model }
      details.push(`${shape}: HTTP ${r.status}: ${r.body}`)
      // A 404 means auth worked but the model is wrong; trying the other header
      // shape cannot help, so stop and say so.
      if (r.status === 404) {
        return { ok: false, error: classify(404, r.body), detail: details.join('\n') }
      }
    }
    return { ok: false, error: classify(401, details.join('\n')), detail: details.join('\n') }
  }

  // ---- OpenAI --------------------------------------------------------------
  if (provider === 'openai') {
    const r = await attempt(
      `https://api.openai.com/v1/models/${encodeURIComponent(model)}`,
      { authorization: `Bearer ${credential.value}` },
      fetchImpl,
      timeoutMs,
    )
    if ('offline' in r) {
      return {
        ok: false,
        error: { kind: 'offline', code: 'KEYCHECK-OFFLINE', message: 'No connection to OpenAI.', retryable: true },
        detail: 'Network request failed before reaching the provider.',
      }
    }
    if ('aborted' in r) {
      return {
        ok: false,
        error: { kind: 'timeout-ambiguous', code: 'KEYCHECK-TIMEOUT', message: 'The check timed out.', retryable: false },
        detail: `No response within ${timeoutMs / 1000}s.`,
      }
    }
    if (r.status >= 200 && r.status < 300) return { ok: true, usedShape: 'bearer', modelId: model }
    return { ok: false, error: classify(r.status, r.body), detail: `HTTP ${r.status}: ${r.body}` }
  }

  // ---- OpenRouter ----------------------------------------------------------
  // GET /api/v1/auth/key is free, non-billing, and proves the key is valid.
  // It does not verify that a specific model is available — OpenRouter routes
  // across many providers — so we test auth only, which is the honest answer.
  if (provider === 'openrouter') {
    const { 'content-type': _, ...headers } = openRouterHeaders(credential.value)
    const r = await attempt(
      'https://openrouter.ai/api/v1/auth/key',
      headers,
      fetchImpl,
      timeoutMs,
    )
    if ('offline' in r) {
      return {
        ok: false,
        error: { kind: 'offline', code: 'KEYCHECK-OFFLINE', message: 'No connection to OpenRouter.', retryable: true },
        detail: 'Network request failed before reaching the provider.',
      }
    }
    if ('aborted' in r) {
      return {
        ok: false,
        error: { kind: 'timeout-ambiguous', code: 'KEYCHECK-TIMEOUT', message: 'The check timed out.', retryable: false },
        detail: `No response within ${timeoutMs / 1000}s.`,
      }
    }
    if (r.status >= 200 && r.status < 300) return { ok: true, usedShape: 'bearer', modelId: model }
    return { ok: false, error: classify(r.status, r.body), detail: `HTTP ${r.status}: ${r.body}` }
  }

  // ---- Google --------------------------------------------------------------
  const r = await attempt(
    `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}`,
    { 'x-goog-api-key': credential.value },
    fetchImpl,
    timeoutMs,
  )
  if ('offline' in r) {
    return {
      ok: false,
      error: { kind: 'offline', code: 'KEYCHECK-OFFLINE', message: 'No connection to Google.', retryable: true },
      detail: 'Network request failed before reaching the provider.',
    }
  }
  if ('aborted' in r) {
    return {
      ok: false,
      error: { kind: 'timeout-ambiguous', code: 'KEYCHECK-TIMEOUT', message: 'The check timed out.', retryable: false },
      detail: `No response within ${timeoutMs / 1000}s.`,
    }
  }
  if (r.status >= 200 && r.status < 300) return { ok: true, usedShape: 'query-param', modelId: model }
  return { ok: false, error: classify(r.status, r.body), detail: `HTTP ${r.status}: ${r.body}` }
}
