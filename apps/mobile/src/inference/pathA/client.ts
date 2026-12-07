import {
  buildAnthropicRequest,
  buildGeminiRequest,
  buildExerciseEstimateInstruction,
  buildOpenAIRequest,
  buildOpenRouterRequest,
  buildTextJsonRequest,
  buildWebLookupRequest,
  computeScanCost,
  EXERCISE_ESTIMATE_PROMPT_VERSION,
  type ProviderId,
} from '@nutai/prompt'
import { errorText } from '../../diagnostics/errors'
import { failureInBody } from '../credential-core'

/**
 * Path A — the cloud inference client.
 *
 * SPEC-accuracy-engine.md §3, PLAN.md D10. A thin wrapper over React Native's
 * `fetch`, deliberately NOT the vendor Node SDKs: those assume Node runtime
 * features Hermes does not guarantee. Non-streaming, one request in, one JSON
 * object out — which removes the single largest RN fetch/ReadableStream risk from
 * the core feature.
 *
 * This is the ONLY place in the app that reads an API key, and the key travels to
 * exactly one destination: the provider the user named.
 */

/**
 * Six distinct states, never a generic toast.
 *
 * Every one of these gets its own copy and its own retry policy, because "an
 * error occurred" tells a user nothing about whether to wait, pay, re-enter a
 * key, or switch paths.
 */
export type ScanFailureKind =
  | 'key-invalid'
  | 'quota-exhausted'
  | 'model-unavailable'
  | 'error-retryable'
  | 'offline'
  | 'content-refusal'
  | 'schema-violation'
  /** The phone could not form a request, for example a key with a character a header cannot carry. */
  | 'bad-request'
  /**
   * A request that may or may not have been billed. NEVER auto-retried: no
   * provider offers an idempotency key for this endpoint, so a naive retry
   * double-bills the user for one photo.
   */
  | 'timeout-ambiguous'

export interface ScanFailure {
  kind: ScanFailureKind
  /** The failure's name, shown on screen: grep it to find the line. "SCAN-HTTP-400". */
  code: string
  /** The cause, for diagnosis: the provider's own error text, or what the phone raised. */
  detail?: string
  message: string
  retryable: boolean
  httpStatus?: number
}

export interface ScanSuccess {
  raw: unknown
  inputTokens: number
  outputTokens: number
  costUsd: number
  latencyMs: number
  promptVersion: string
}

export type ScanOutcome = { ok: true; value: ScanSuccess } | { ok: false; error: ScanFailure }

export interface Credential {
  kind: 'api_key' | 'oauth'
  value: string
}

export interface ScanRequest {
  provider: ProviderId
  model: string
  credential: Credential
  imagesBase64: readonly string[]
  localSignalsBlock: string
  /** A typed or dictated meal. Sent with `imagesBase64: []`. */
  description?: string
  jsonSchema: unknown
  timeoutMs?: number
}

const DEFAULT_TIMEOUT_MS = 45_000
const CUT_OFF = 'The reply was cut off or empty. Try again.'

/** Which call failed: a meal scan, a label/exercise read, or a web lookup. */
type Where = 'SCAN' | 'READ' | 'LOOKUP'

/** The provider's own explanation of an HTTP error. Not for 401/403: that reply can echo the key. */
function providerSays(status: number, body: string): string | undefined {
  if (status === 401 || status === 403) return undefined
  let said: unknown = body
  try {
    const j = JSON.parse(body) as Record<string, any>
    said = j?.error?.message ?? j?.message ?? body
  } catch {
    // Not JSON (a gateway's HTML page): the start of it is still a clue.
  }
  return errorText(typeof said === 'string' ? said : JSON.stringify(said)) || undefined
}

function classify(where: Where, status: number, body: string): ScanFailure {
  // The body says more than the status: a Gemini bad key is a 400 and an OpenAI empty balance is a 429.
  const inBody = failureInBody(body)
  const said = inBody === 'key-invalid' ? undefined : providerSays(status, body)
  const at = { code: `${where}-HTTP-${status}`, httpStatus: status, ...(said ? { detail: said } : {}) }
  if (status === 401 || status === 403 || inBody === 'key-invalid') {
    return { kind: 'key-invalid', message: 'That key was rejected by the provider.', retryable: false, ...at }
  }
  if (status === 402 || inBody === 'quota-exhausted') {
    return { kind: 'quota-exhausted', message: 'Your provider account is out of credit.', retryable: false, ...at }
  }
  if (status === 404) {
    return { kind: 'model-unavailable', message: 'That model is not available on your account.', retryable: false, ...at }
  }
  if (status === 429) {
    return { kind: 'error-retryable', message: 'The provider is rate-limiting. Try again shortly.', retryable: true, ...at }
  }
  if (status >= 500) {
    return { kind: 'error-retryable', message: 'The provider had a server error.', retryable: true, ...at }
  }
  if (/refus|safety|policy/i.test(body)) {
    return { kind: 'content-refusal', message: 'The provider declined to analyze this image.', retryable: false, ...at }
  }
  return { kind: 'error-retryable', message: `Unexpected response (${status}).`, retryable: true, ...at }
}

/** Pull the model's reply out of each provider's differently-shaped envelope. Parsing it is the caller's job. */
function extractReply(provider: ProviderId, json: unknown): { text: unknown; inputTokens: number; outputTokens: number } {
  const j = (json ?? {}) as Record<string, any>
  if (provider === 'anthropic') {
    return { text: j.content?.[0]?.text, inputTokens: j.usage?.input_tokens ?? 0, outputTokens: j.usage?.output_tokens ?? 0 }
  }
  if (provider === 'openai' || provider === 'openrouter') {
    return {
      text: j.choices?.[0]?.message?.content,
      inputTokens: j.usage?.prompt_tokens ?? 0,
      outputTokens: j.usage?.completion_tokens ?? 0,
    }
  }
  return {
    text: j.candidates?.[0]?.content?.parts?.[0]?.text,
    inputTokens: j.usageMetadata?.promptTokenCount ?? 0,
    outputTokens: j.usageMetadata?.candidatesTokenCount ?? 0,
  }
}

/**
 * The reply as JSON, or undefined. Without a structured-output mode (the
 * schemaless retry) models wrap the object in a markdown fence or a sentence,
 * so the outermost braces are tried before giving up.
 */
function parseReply(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    const start = text.indexOf('{')
    const end = text.lastIndexOf('}')
    if (start < 0 || end <= start) return undefined
    try {
      return JSON.parse(text.slice(start, end + 1))
    } catch {
      return undefined
    }
  }
}

export async function runScan(req: ScanRequest, fetchImpl: typeof fetch = fetch): Promise<ScanOutcome> {
  const input = {
    model: req.model,
    imagesBase64: req.imagesBase64,
    localSignalsBlock: req.localSignalsBlock,
    ...(req.description ? { description: req.description } : {}),
    jsonSchema: req.jsonSchema,
  }

  const built =
    req.provider === 'anthropic'
      ? buildAnthropicRequest(input, req.credential)
      : req.provider === 'openai'
        ? buildOpenAIRequest(input, req.credential.value)
        : req.provider === 'openrouter'
          ? buildOpenRouterRequest(input, req.credential.value)
          : buildGeminiRequest(input, req.credential.value)

  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), req.timeoutMs ?? DEFAULT_TIMEOUT_MS)
  const started = Date.now()

  try {
    const res = await fetchImpl(built.url, {
      method: 'POST',
      headers: built.headers,
      body: JSON.stringify(built.body),
      signal: controller.signal,
    })

    const text = await res.text()
    if (!res.ok) return { ok: false, error: classify('SCAN', res.status, text) }

    let json: unknown
    try {
      json = JSON.parse(text)
    } catch {
      return { ok: false, error: { kind: 'schema-violation', code: 'SCAN-ENVELOPE-JSON', message: CUT_OFF, retryable: true } }
    }

    if (req.provider === 'anthropic' && (json as { stop_reason?: unknown } | null)?.stop_reason === 'refusal') {
      return { ok: false, error: { kind: 'content-refusal', code: 'SCAN-REFUSED', message: 'The provider declined to analyze this image.', retryable: false } }
    }
    const extracted = extractReply(req.provider, json)
    if (extracted.text == null) {
      return { ok: false, error: { kind: 'schema-violation', code: 'SCAN-REPLY-EMPTY', message: CUT_OFF, retryable: true } }
    }
    const raw = typeof extracted.text === 'string' ? parseReply(extracted.text) : extracted.text
    if (raw == null) {
      return {
        ok: false,
        error: {
          kind: 'schema-violation',
          code: 'SCAN-REPLY-NOT-JSON',
          // How the reply starts: a refusal sentence and an answer cut off mid-object look different.
          detail: errorText(String(extracted.text).slice(0, 80)),
          message: CUT_OFF,
          // A large meal can hit the token limit mid-object; the same photo often fits on the next try.
          retryable: true,
        },
      }
    }

    return {
      ok: true,
      value: {
        raw,
        inputTokens: extracted.inputTokens,
        outputTokens: extracted.outputTokens,
        // Real token counts, never an estimate, so the ledger shows an actual
        // dollar figure rather than a guess.
        costUsd: computeScanCost(req.provider, req.model, extracted.inputTokens, extracted.outputTokens),
        latencyMs: Date.now() - started,
        promptVersion: built.promptVersion,
      },
    }
  } catch (err) {
    const aborted = (err as Error)?.name === 'AbortError'
    if (aborted) {
      // The request MAY have been billed. Never auto-retry — no provider offers
      // an idempotency key here, so a retry can double-charge for one photo. The
      // user is told, and chooses.
      return {
        ok: false,
        error: {
          kind: 'timeout-ambiguous',
          code: 'SCAN-TIMEOUT',
          message: 'The request timed out. It may still have been charged, so we will not retry automatically.',
          retryable: false,
        },
      }
    }
    return { ok: false, error: { kind: 'offline', code: 'SCAN-OFFLINE', detail: errorText(err), message: 'No connection to the provider.', retryable: true } }
  } finally {
    clearTimeout(timer)
  }
}

/**
 * The scan with a structural safety net.
 *
 * A provider that rejects our schema DIALECT (a structural 400, before auth or
 * billing) should not brick scanning: the same request is retried once with no
 * structured-output mode at all, relying on the prompt plus client-side Zod.
 * That retry costs nothing extra — a structurally rejected request is never
 * billed. Auth failures (401/403) and everything else pass through untouched.
 */
export async function runScanWithFallback(
  req: ScanRequest,
  fetchImpl: typeof fetch = fetch,
): Promise<ScanOutcome & { usedSchemaFallback?: boolean; /** Why the first, schema-bound request was refused. */ schemaRefused?: string }> {
  const first = await runScan(req, fetchImpl)
  // A 400 that is really a bad key or an empty balance is not a schema problem: a second request cannot help.
  const structural =
    !first.ok && first.error.httpStatus === 400 && req.jsonSchema != null && first.error.kind !== 'key-invalid' && first.error.kind !== 'quota-exhausted'
  if (!structural) return first

  const second = await runScan({ ...req, jsonSchema: null }, fetchImpl)
  // Kept: a reply written with no schema enforced is the likeliest to break validation later, and this says why it was.
  const schemaRefused = [first.error.code, first.error.detail].filter(Boolean).join(': ')
  return second.ok ? { ...second, usedSchemaFallback: true, schemaRefused } : first
}

/**
 * Free-text exercise estimate — the one exercise path a model owns, labeled
 * as such in the UI. Text in, {label, duration_min, calories_kcal} out.
 */
export async function runExerciseEstimate(
  provider: ProviderId,
  input: { model: string; description: string; weightKg: number | null },
  credential: Credential,
  fetchImpl: typeof fetch = fetch,
  timeoutMs = 20_000,
): Promise<WebLookupOutcome> {
  const built = buildTextJsonRequest(
    provider,
    { model: input.model, instruction: buildExerciseEstimateInstruction(input.description, input.weightKg) },
    credential,
    EXERCISE_ESTIMATE_PROMPT_VERSION,
  )
  return postVisionJson(provider, built, fetchImpl, timeoutMs)
}

async function postVisionJson(
  provider: ProviderId,
  built: { url: string; headers: Record<string, string>; body: unknown },
  fetchImpl: typeof fetch,
  timeoutMs: number,
): Promise<WebLookupOutcome> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    const res = await fetchImpl(built.url, {
      method: 'POST',
      headers: built.headers,
      body: JSON.stringify(built.body),
      signal: controller.signal,
    })
    const text = await res.text()
    if (!res.ok) return { ok: false, error: classify('READ', res.status, text) }

    let j: Record<string, any>
    try {
      j = JSON.parse(text) as Record<string, any>
    } catch {
      return { ok: false, error: { kind: 'schema-violation', code: 'READ-ENVELOPE-JSON', message: 'The provider returned malformed JSON.', retryable: false } }
    }

    let out: string | null = null
    if (provider === 'anthropic') {
      const texts = (j.content ?? []).filter((b: any) => b?.type === 'text')
      out = texts.length ? texts[texts.length - 1].text : null
    } else if (provider === 'openai' || provider === 'openrouter') {
      out = j.choices?.[0]?.message?.content ?? null
    } else {
      out = (j.candidates?.[0]?.content?.parts ?? []).map((p: any) => p?.text ?? '').join('') || null
    }
    if (!out) {
      return { ok: false, error: { kind: 'schema-violation', code: 'READ-REPLY-EMPTY', message: 'The provider returned no text.', retryable: false } }
    }

    const fenced = out.replace(/```(?:json)?/g, '').trim()
    const start = fenced.indexOf('{')
    const end = fenced.lastIndexOf('}')
    if (start < 0 || end <= start) {
      return { ok: false, error: { kind: 'schema-violation', code: 'READ-REPLY-NO-JSON', detail: errorText(out.slice(0, 80)), message: 'No JSON in the response.', retryable: false } }
    }
    try {
      return { ok: true, raw: JSON.parse(fenced.slice(start, end + 1)) }
    } catch {
      return { ok: false, error: { kind: 'schema-violation', code: 'READ-REPLY-NOT-JSON', detail: errorText(out.slice(0, 80)), message: 'The response JSON did not parse.', retryable: false } }
    }
  } catch (err) {
    if ((err as Error)?.name === 'AbortError') {
      return { ok: false, error: { kind: 'timeout-ambiguous', code: 'READ-TIMEOUT', message: 'The scan timed out.', retryable: false } }
    }
    return { ok: false, error: { kind: 'offline', code: 'READ-OFFLINE', detail: errorText(err), message: 'No connection to the provider.', retryable: true } }
  } finally {
    clearTimeout(timer)
  }
}

/**
 * The web-lookup refinement call — the provider's server-side search tool.
 *
 * No structured-output mode here (it does not compose with search on every
 * provider), so the JSON is fished out of prose defensively: last text block,
 * markdown fences stripped, outermost braces isolated. The caller validates
 * with WebLookupResultZ — this function only transports.
 */
export interface WebLookupOutcome {
  ok: boolean
  raw?: unknown
  error?: ScanFailure
}

export async function runWebLookup(
  provider: ProviderId,
  input: {
    model: string
    itemName: string
    brand: string | null
    visualContext?: string | null
    packAmount?: { amount: number; unit: 'g' | 'ml' } | null
    deviceText?: readonly string[] | null
  },
  credential: Credential,
  fetchImpl: typeof fetch = fetch,
  timeoutMs = 30_000,
): Promise<WebLookupOutcome> {
  const built = buildWebLookupRequest(provider, input, credential)
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    const res = await fetchImpl(built.url, {
      method: 'POST',
      headers: built.headers,
      body: JSON.stringify(built.body),
      signal: controller.signal,
    })
    const text = await res.text()
    if (!res.ok) return { ok: false, error: classify('LOOKUP', res.status, text) }

    let j: Record<string, any>
    try {
      j = JSON.parse(text) as Record<string, any>
    } catch {
      return { ok: false, error: { kind: 'schema-violation', code: 'LOOKUP-ENVELOPE-JSON', message: 'The provider returned malformed JSON.', retryable: false } }
    }
    let out: string | null = null
    if (provider === 'anthropic') {
      // Content is a block ARRAY interleaving tool use and text; the answer is
      // the LAST text block, not the first.
      const texts = (j.content ?? []).filter((b: any) => b?.type === 'text')
      out = texts.length ? texts[texts.length - 1].text : null
    } else if (provider === 'openai') {
      // Responses API: output[] items; the message item holds output_text parts.
      const msg = (j.output ?? []).find((o: any) => o?.type === 'message')
      out = msg?.content?.map((c: any) => c?.text ?? '').join('') ?? j.output_text ?? null
    } else if (provider === 'openrouter') {
      // OpenRouter uses chat-completions, not the Responses API.
      out = j.choices?.[0]?.message?.content ?? null
    } else {
      out = (j.candidates?.[0]?.content?.parts ?? []).map((p: any) => p?.text ?? '').join('') || null
    }
    if (!out) {
      return { ok: false, error: { kind: 'schema-violation', code: 'LOOKUP-REPLY-EMPTY', message: 'The provider returned no text.', retryable: false } }
    }

    const fenced = out.replace(/```(?:json)?/g, '').trim()
    const start = fenced.indexOf('{')
    const end = fenced.lastIndexOf('}')
    if (start < 0 || end <= start) {
      return { ok: false, error: { kind: 'schema-violation', code: 'LOOKUP-REPLY-NO-JSON', detail: errorText(out.slice(0, 80)), message: 'No JSON in the response.', retryable: false } }
    }
    try {
      return { ok: true, raw: JSON.parse(fenced.slice(start, end + 1)) }
    } catch {
      return { ok: false, error: { kind: 'schema-violation', code: 'LOOKUP-REPLY-NOT-JSON', detail: errorText(out.slice(0, 80)), message: 'The response JSON did not parse.', retryable: false } }
    }
  } catch (err) {
    if ((err as Error)?.name === 'AbortError') {
      return { ok: false, error: { kind: 'timeout-ambiguous', code: 'LOOKUP-TIMEOUT', message: 'The lookup timed out.', retryable: false } }
    }
    return { ok: false, error: { kind: 'offline', code: 'LOOKUP-OFFLINE', detail: errorText(err), message: 'No connection to the provider.', retryable: true } }
  } finally {
    clearTimeout(timer)
  }
}
