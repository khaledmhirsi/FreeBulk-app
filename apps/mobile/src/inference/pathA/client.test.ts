import { describe, expect, it, vi } from 'vitest'
import { validatePayload } from '@nutai/pipeline'
import { runScan, runScanWithFallback, runWebLookup } from './client'
import { DESCRIBED_MEAL_FIXTURE } from './described-meal.fixture'

/**
 * The cloud client against scripted responses: envelope extraction for every
 * provider, the structural-400 fallback, and the defensive JSON fishing that
 * the tool-using calls need. No network — every byte is scripted.
 */

type Call = { url: string; body: any }

function scripted(responses: Array<{ status: number; body: string }>) {
  const calls: Call[] = []
  const impl = vi.fn(async (url: any, init: any) => {
    calls.push({ url: String(url), body: init?.body ? JSON.parse(init.body) : undefined })
    const r = responses[Math.min(calls.length - 1, responses.length - 1)]!
    return { ok: r.status >= 200 && r.status < 300, status: r.status, text: async () => r.body } as Response
  })
  return { calls, impl: impl as unknown as typeof fetch }
}

const SCAN_REQ = (jsonSchema: unknown = { type: 'object' }) => ({
  provider: 'anthropic' as const,
  model: 'claude-haiku-4-5-20251001',
  credential: { kind: 'api_key' as const, value: 'sk' },
  imagesBase64: ['AAAA'],
  localSignalsBlock: '',
  jsonSchema,
})

describe('runScan envelope extraction', () => {
  it('anthropic: parses the JSON out of content[0].text and keeps REAL token counts', async () => {
    const { impl } = scripted([
      {
        status: 200,
        body: JSON.stringify({
          content: [{ type: 'text', text: '{"is_food":true}' }],
          usage: { input_tokens: 1200, output_tokens: 340 },
        }),
      },
    ])
    const r = await runScan(SCAN_REQ(), impl)
    expect(r.ok).toBe(true)
    if (r.ok) {
      expect(r.value.raw).toEqual({ is_food: true })
      expect(r.value.inputTokens).toBe(1200)
      expect(r.value.outputTokens).toBe(340)
      // Cost is arithmetic from the catalog price, never an estimate.
      expect(r.value.costUsd).toBeCloseTo((1200 * 1 + 340 * 5) / 1_000_000, 8)
    }
  })

  it('openai: choices[0].message.content', async () => {
    const { impl } = scripted([
      {
        status: 200,
        body: JSON.stringify({
          choices: [{ message: { content: '{"x":1}' } }],
          usage: { prompt_tokens: 10, completion_tokens: 5 },
        }),
      },
    ])
    const r = await runScan({ ...SCAN_REQ(), provider: 'openai' }, impl)
    expect(r.ok).toBe(true)
    if (r.ok) expect(r.value.raw).toEqual({ x: 1 })
  })

  it('gemini: candidates[0].content.parts[0].text', async () => {
    const { impl } = scripted([
      {
        status: 200,
        body: JSON.stringify({
          candidates: [{ content: { parts: [{ text: '{"y":2}' }] } }],
          usageMetadata: { promptTokenCount: 9, candidatesTokenCount: 3 },
        }),
      },
    ])
    const r = await runScan({ ...SCAN_REQ(), provider: 'google' }, impl)
    expect(r.ok).toBe(true)
    if (r.ok) expect(r.value.raw).toEqual({ y: 2 })
  })

  it('names the six failure states from status codes', async () => {
    for (const [status, kind] of [
      [401, 'key-invalid'],
      [402, 'quota-exhausted'],
      [404, 'model-unavailable'],
      [429, 'error-retryable'],
      [500, 'error-retryable'],
    ] as const) {
      const { impl } = scripted([{ status, body: '{}' }])
      const r = await runScan(SCAN_REQ(), impl)
      expect(r.ok).toBe(false)
      if (!r.ok) expect(r.error.kind, `status ${status}`).toBe(kind)
    }
  })
})

describe('runScanWithFallback', () => {
  it('retries a structural 400 once with NO structured output', async () => {
    const { calls, impl } = scripted([
      { status: 400, body: '{"error":"schema not supported"}' },
      {
        status: 200,
        body: JSON.stringify({ content: [{ type: 'text', text: '{"ok":true}' }], usage: {} }),
      },
    ])
    const r = await runScanWithFallback(SCAN_REQ(), impl)
    expect(r.ok).toBe(true)
    expect(r.usedSchemaFallback).toBe(true)
    expect(calls).toHaveLength(2)
    // First request carried the schema; the retry must NOT.
    expect(JSON.stringify(calls[0]!.body)).toContain('output_config')
    expect(JSON.stringify(calls[1]!.body)).not.toContain('output_config')
  })

  it('does NOT retry auth failures — a 401 is not a dialect problem', async () => {
    const { calls, impl } = scripted([{ status: 401, body: '{}' }])
    const r = await runScanWithFallback(SCAN_REQ(), impl)
    expect(r.ok).toBe(false)
    expect(calls).toHaveLength(1)
  })

  it('does not loop: a 400 on the schema-free retry reports the ORIGINAL error', async () => {
    const { calls, impl } = scripted([
      { status: 400, body: '{"error":"first"}' },
      { status: 400, body: '{"error":"second"}' },
    ])
    const r = await runScanWithFallback(SCAN_REQ(), impl)
    expect(r.ok).toBe(false)
    expect(calls).toHaveLength(2)
  })
})

describe('runWebLookup JSON fishing', () => {
  it('anthropic: takes the LAST text block — tool blocks interleave before it', async () => {
    const { impl } = scripted([
      {
        status: 200,
        body: JSON.stringify({
          content: [
            { type: 'text', text: 'Searching…' },
            { type: 'server_tool_use', name: 'web_search' },
            { type: 'web_search_tool_result', content: [] },
            { type: 'text', text: '```json\n{"found":true,"source_url":"https://x.com","question":null,"options":[]}\n```' },
          ],
        }),
      },
    ])
    const r = await runWebLookup('anthropic', { model: 'm', itemName: 'x', brand: null }, { kind: 'api_key', value: 'k' }, impl)
    expect(r.ok).toBe(true)
    expect((r.raw as any).found).toBe(true)
  })

  it('openai Responses API: finds the message item in output[]', async () => {
    const { impl } = scripted([
      {
        status: 200,
        body: JSON.stringify({
          output: [
            { type: 'web_search_call' },
            { type: 'message', content: [{ type: 'output_text', text: '{"found":false,"source_url":null,"question":null,"options":[]}' }] },
          ],
        }),
      },
    ])
    const r = await runWebLookup('openai', { model: 'm', itemName: 'x', brand: null }, { kind: 'api_key', value: 'k' }, impl)
    expect(r.ok).toBe(true)
    expect((r.raw as any).found).toBe(false)
  })

  it('prose with no JSON object is schema-violation, not a crash and not offline', async () => {
    const { impl } = scripted([
      { status: 200, body: JSON.stringify({ content: [{ type: 'text', text: 'I could not find anything.' }] }) },
    ])
    const r = await runWebLookup('anthropic', { model: 'm', itemName: 'x', brand: null }, { kind: 'api_key', value: 'k' }, impl)
    expect(r.ok).toBe(false)
    expect(r.error?.kind).toBe('schema-violation')
  })
})

describe('OpenRouter provider', () => {
  it('openrouter scan: same OpenAI envelope, routed to openrouter.ai', async () => {
    const { calls, impl } = scripted([
      {
        status: 200,
        body: JSON.stringify({
          choices: [{ message: { content: '{"z":3}' } }],
          usage: { prompt_tokens: 100, completion_tokens: 50 },
        }),
      },
    ])
    const r = await runScan({ ...SCAN_REQ(), provider: 'openrouter', model: 'google/gemini-2.5-flash-lite' }, impl)
    expect(r.ok).toBe(true)
    if (r.ok) {
      expect(r.value.raw).toEqual({ z: 3 })
      expect(r.value.inputTokens).toBe(100)
      expect(r.value.outputTokens).toBe(50)
    }
    expect(calls[0]!.url).toBe('https://openrouter.ai/api/v1/chat/completions')
    expect(calls[0]!.body.model).toBe('google/gemini-2.5-flash-lite')
  })

  it('openrouter web lookup: uses chat completions, not the Responses API', async () => {
    const { calls, impl } = scripted([
      {
        status: 200,
        body: JSON.stringify({
          choices: [{ message: { content: '{"found":true,"source_url":"https://x.com","question":null,"options":[]}' } }],
        }),
      },
    ])
    const r = await runWebLookup('openrouter', { model: 'm', itemName: 'x', brand: null }, { kind: 'api_key', value: 'k' }, impl)
    expect(r.ok).toBe(true)
    expect((r.raw as any).found).toBe(true)
    expect(calls[0]!.url).toBe('https://openrouter.ai/api/v1/chat/completions')
  })

})

describe('a described meal: text in, the same payload out', () => {
  const description = '200 g chicken breast, a cup of cooked rice and a tablespoon of olive oil'
  const reply = (payload: unknown) => ({
    status: 200,
    body: JSON.stringify({ content: [{ type: 'text', text: JSON.stringify(payload) }], usage: { input_tokens: 900, output_tokens: 600 } }),
  })

  it('sends the words and no image, and the fixture response passes validation', async () => {
    const { impl, calls } = scripted([reply(DESCRIBED_MEAL_FIXTURE)])
    const r = await runScan({ ...SCAN_REQ(), imagesBase64: [], description }, impl)

    const content = calls[0]!.body.messages[0].content
    expect(content).toHaveLength(1)
    expect(content[0].type).toBe('text')
    expect(content[0].text).toContain(description)

    expect(r.ok).toBe(true)
    if (!r.ok) return
    const payload = validatePayload(r.value.raw)
    expect(payload?.items.map((i) => i.stated_amount?.unit ?? null)).toEqual(['g', 'cup', 'tbsp', 'count', null])
    // Billed like any scan: real tokens, real price.
    expect(r.value.costUsd).toBeGreaterThan(0)
  })

  it('a response with a unit outside the schema is unusable, not silently coerced', async () => {
    const bad = structuredClone(DESCRIBED_MEAL_FIXTURE) as any
    bad.items[1].stated_amount = { value: 1, unit: 'bowl' }
    const { impl } = scripted([reply(bad)])
    const r = await runScan({ ...SCAN_REQ(), imagesBase64: [], description }, impl)
    expect(r.ok && validatePayload(r.value.raw)).toBeNull()
  })

  it('still falls back to schemaless mode on a structural 400', async () => {
    const { impl, calls } = scripted([{ status: 400, body: 'bad schema' }, reply(DESCRIBED_MEAL_FIXTURE)])
    const r = await runScanWithFallback({ ...SCAN_REQ(), imagesBase64: [], description }, impl)
    expect(r.ok).toBe(true)
    expect(calls).toHaveLength(2)
    expect(calls[1]!.body.messages[0].content[0].text).toContain(description)
  })
})

describe('every provider failure names itself', () => {
  const body200 = (text: string) => JSON.stringify({ content: [{ type: 'text', text }] })

  it('an HTTP error carries its status in the name and the provider’s own words as detail', async () => {
    const { impl } = scripted([{ status: 400, body: JSON.stringify({ error: { message: 'image exceeds 5 MB maximum' } }) }])
    const r = await runScan(SCAN_REQ(null), impl)
    expect(r.ok).toBe(false)
    if (!r.ok) {
      expect(r.error.code).toBe('SCAN-HTTP-400')
      expect(r.error.detail).toBe('image exceeds 5 MB maximum')
    }
  })

  it('a rejected key never shows the provider’s reply, which can echo the key', async () => {
    const { impl } = scripted([{ status: 401, body: JSON.stringify({ error: { message: 'Incorrect API key provided: sk-abc12345678' } }) }])
    const r = await runScan(SCAN_REQ(), impl)
    if (!r.ok) {
      expect(r.error.code).toBe('SCAN-HTTP-401')
      expect(r.error.detail).toBeUndefined()
    }
  })

  it('tells apart: envelope not JSON, no reply text, reply text not JSON', async () => {
    const codeOf = async (body: string) => {
      const r = await runScan(SCAN_REQ(), scripted([{ status: 200, body }]).impl)
      return r.ok ? 'ok' : r.error.code
    }
    expect(await codeOf('<html>gateway</html>')).toBe('SCAN-ENVELOPE-JSON')
    expect(await codeOf(JSON.stringify({ content: [] }))).toBe('SCAN-REPLY-EMPTY')
    expect(await codeOf(body200('Sorry, I cannot help with that.'))).toBe('SCAN-REPLY-NOT-JSON')
  })

  it('shows how an unparseable reply starts, so a cut-off answer is recognisable', async () => {
    const r = await runScan(SCAN_REQ(), scripted([{ status: 200, body: body200('{"is_food": true, "items": [{"name": "wr') }]).impl)
    if (!r.ok) expect(r.error.detail).toContain('{"is_food": true')
    expect(r.ok).toBe(false)
  })

  it('reads a reply wrapped in a markdown fence, as models do without structured output', async () => {
    const r = await runScan(SCAN_REQ(null), scripted([{ status: 200, body: body200('```json\n{"is_food":true}\n```') }]).impl)
    expect(r.ok).toBe(true)
    if (r.ok) expect(r.value.raw).toEqual({ is_food: true })
  })

  it('names a timeout and a dead connection, with the cause the phone raised', async () => {
    const abort = Object.assign(new Error('Aborted'), { name: 'AbortError' })
    const timedOut = await runScan(SCAN_REQ(), (async () => Promise.reject(abort)) as unknown as typeof fetch)
    const offline = await runScan(SCAN_REQ(), (async () => Promise.reject(new TypeError('Network request failed'))) as unknown as typeof fetch)
    expect(!timedOut.ok && timedOut.error.code).toBe('SCAN-TIMEOUT')
    expect(!offline.ok && offline.error.code).toBe('SCAN-OFFLINE')
    expect(!offline.ok && offline.error.detail).toBe('TypeError: Network request failed')
  })

  it('lookup calls use their own names', async () => {
    const cred = { kind: 'api_key' as const, value: 'sk' }
    const lookup = await runWebLookup('openai', { model: 'gpt-4o-mini', itemName: 'x', brand: null }, cred, scripted([{ status: 200, body: JSON.stringify({ output: [] }) }]).impl)
    expect(lookup.error?.code).toBe('LOOKUP-REPLY-EMPTY')
  })
})

describe('runScanWithFallback keeps the reason it fell back', () => {
  it('a reply from the schemaless retry says why the schema was refused', async () => {
    const { impl } = scripted([
      { status: 400, body: JSON.stringify({ error: { message: 'Unknown name "const" at generation_config.response_schema' } }) },
      { status: 200, body: JSON.stringify({ content: [{ type: 'text', text: '{"is_food":true}' }] }) },
    ])
    const r = await runScanWithFallback(SCAN_REQ(), impl)
    expect(r.ok).toBe(true)
    expect(r.schemaRefused).toBe('SCAN-HTTP-400: Unknown name "const" at generation_config.response_schema')
  })

  it('a first-try success carries no such note', async () => {
    const { impl } = scripted([{ status: 200, body: JSON.stringify({ content: [{ type: 'text', text: '{"is_food":true}' }] }) }])
    expect((await runScanWithFallback(SCAN_REQ(), impl)).schemaRefused).toBeUndefined()
  })
})

describe('provider failures that a retry cannot fix', () => {
  it('a Gemini 400 API_KEY_INVALID is key-invalid, and is not re-sent without the schema', async () => {
    const { calls, impl } = scripted([{ status: 400, body: '{"error":{"message":"API key not valid.","details":[{"reason":"API_KEY_INVALID"}]}}' }])
    const out = await runScanWithFallback({ ...SCAN_REQ(), provider: 'google' }, impl)
    expect(out.ok).toBe(false)
    if (!out.ok) {
      expect(out.error.kind).toBe('key-invalid')
      expect(out.error.retryable).toBe(false)
    }
    expect(calls).toHaveLength(1)
  })

  it('an OpenAI 429 insufficient_quota is quota-exhausted, not a rate limit', async () => {
    const { impl } = scripted([{ status: 429, body: '{"error":{"code":"insufficient_quota","message":"You exceeded your current quota"}}' }])
    const out = await runScan({ ...SCAN_REQ(), provider: 'openai' }, impl)
    if (out.ok) throw new Error('expected a failure')
    expect(out.error.kind).toBe('quota-exhausted')
    expect(out.error.retryable).toBe(false)
  })

  it('an Anthropic 400 low credit balance is quota-exhausted and is not re-sent', async () => {
    const { calls, impl } = scripted([{ status: 400, body: '{"error":{"message":"Your credit balance is too low to access the Anthropic API."}}' }])
    const out = await runScanWithFallback(SCAN_REQ(), impl)
    if (out.ok) throw new Error('expected a failure')
    expect(out.error.kind).toBe('quota-exhausted')
    expect(calls).toHaveLength(1)
  })
})

describe('a bad reply', () => {
  it('a truncated reply is retryable', async () => {
    const { impl } = scripted([{ status: 200, body: JSON.stringify({ content: [{ type: 'text', text: '{"items":[{"name":"rice"' }], usage: {} }) }])
    const out = await runScan(SCAN_REQ(), impl)
    if (out.ok) throw new Error('expected a failure')
    expect(out.error.code).toBe('SCAN-REPLY-NOT-JSON')
    expect(out.error.retryable).toBe(true)
    expect(out.error.message).toBe('The reply was cut off or empty. Try again.')
  })

  it('an empty reply is retryable', async () => {
    const { impl } = scripted([{ status: 200, body: JSON.stringify({ content: [], usage: {} }) }])
    const out = await runScan(SCAN_REQ(), impl)
    if (out.ok) throw new Error('expected a failure')
    expect(out.error.code).toBe('SCAN-REPLY-EMPTY')
    expect(out.error.retryable).toBe(true)
  })

  it('an Anthropic refusal stop is a content refusal, not retryable', async () => {
    const { impl } = scripted([{ status: 200, body: JSON.stringify({ stop_reason: 'refusal', content: [], usage: {} }) }])
    const out = await runScan(SCAN_REQ(), impl)
    if (out.ok) throw new Error('expected a failure')
    expect(out.error.kind).toBe('content-refusal')
    expect(out.error.retryable).toBe(false)
  })
})
