import { describe, expect, it } from 'vitest'
import { VISION_WIRE_SCHEMA } from '@nutai/core-schema'
import { anthropicWireSchema, geminiWireSchema, openAiWireSchema } from './wire-transforms.js'
import {
  buildAnthropicWebLookupRequest,
  buildGeminiWebLookupRequest,
  buildOpenAIWebLookupRequest,
  buildWebLookupInstruction,
} from './web-lookup.js'

/**
 * These tests assert each provider's DOCUMENTED structural constraints against
 * the real generated schema — not a fixture — so "zod schema changed and now a
 * provider 400s" is caught here instead of as a mystery failure on device.
 */

type Node = Record<string, unknown>
const isObj = (v: unknown): v is Node => typeof v === 'object' && v !== null && !Array.isArray(v)

function collectNodes(root: unknown): Node[] {
  const out: Node[] = []
  const stack: unknown[] = [root]
  while (stack.length) {
    const n = stack.pop()
    if (Array.isArray(n)) {
      stack.push(...n)
      continue
    }
    if (!isObj(n)) continue
    out.push(n)
    for (const [k, v] of Object.entries(n)) {
      if (k === 'properties' && isObj(v)) stack.push(...Object.values(v))
      else if (typeof v === 'object') stack.push(v)
    }
  }
  return out
}

const BOUNDS = ['minimum', 'maximum', 'minLength', 'maxLength', 'minItems', 'maxItems', 'pattern', 'format', 'multipleOf']

describe('the base wire schema', () => {
  it('is generated from the Zod source of truth and describes the payload', () => {
    const props = (VISION_WIRE_SCHEMA as Node)['properties'] as Node
    expect(props).toBeTruthy()
    expect(Object.keys(props)).toEqual(
      expect.arrayContaining(['schema_version', 'is_food', 'items', 'meal_overall']),
    )
  })

  it('contains no $ref — every provider dialect requires inlined schemas', () => {
    expect(JSON.stringify(VISION_WIRE_SCHEMA)).not.toContain('"$ref"')
  })
})

describe('openAiWireSchema (strict mode)', () => {
  const s = openAiWireSchema(VISION_WIRE_SCHEMA)
  const nodes = collectNodes(s)

  it('marks every object node additionalProperties:false with ALL keys required', () => {
    const objects = nodes.filter((n) => n['type'] === 'object' && isObj(n['properties']))
    expect(objects.length).toBeGreaterThan(3)
    for (const o of objects) {
      expect(o['additionalProperties']).toBe(false)
      expect((o['required'] as string[]).sort()).toEqual(Object.keys(o['properties'] as Node).sort())
    }
  })

  it('carries no bounds — those are enforced by the client-side Zod validator', () => {
    for (const n of nodes) for (const b of BOUNDS) expect(n).not.toHaveProperty(b)
  })
})

describe('anthropicWireSchema', () => {
  const nodes = collectNodes(anthropicWireSchema(VISION_WIRE_SCHEMA))

  it('strips bounds and pattern, which Anthropic structured outputs reject', () => {
    for (const n of nodes) for (const b of BOUNDS) expect(n).not.toHaveProperty(b)
  })

  it('drops the $schema meta key', () => {
    expect(anthropicWireSchema(VISION_WIRE_SCHEMA)).not.toHaveProperty('$schema')
  })
})

describe('geminiWireSchema (OpenAPI subset)', () => {
  const nodes = collectNodes(geminiWireSchema(VISION_WIRE_SCHEMA))

  it('never uses a type array containing null — nullability is `nullable: true`', () => {
    for (const n of nodes) {
      const t = n['type']
      if (Array.isArray(t)) expect(t).not.toContain('null')
    }
  })

  it('carries no additionalProperties or bounds', () => {
    for (const n of nodes) {
      expect(n).not.toHaveProperty('additionalProperties')
      for (const b of BOUNDS) expect(n).not.toHaveProperty(b)
    }
  })
})

describe('web lookup requests', () => {
  const input = { model: 'm', itemName: 'Spicy Chicken Sandwich', brand: 'Chick-fil-A' }

  it('demands transcription with a source, never estimation', () => {
    const p = buildWebLookupInstruction(input)
    expect(p).toMatch(/TRANSCRIBE/)
    expect(p).toMatch(/source_url/)
    expect(p).toMatch(/up to 6/)
  })

  it('anthropic: server-side web_search tool, both credential shapes', () => {
    const k = buildAnthropicWebLookupRequest(input, { kind: 'api_key', value: 'sk' })
    const o = buildAnthropicWebLookupRequest(input, { kind: 'oauth', value: 'tok' })
    expect((k.body as any).tools[0].type).toBe('web_search_20250305')
    expect(k.headers['x-api-key']).toBe('sk')
    expect(o.headers['anthropic-beta']).toBe('oauth-2025-04-20')
  })

  it('openai: uses the Responses API, where web_search lives', () => {
    const r = buildOpenAIWebLookupRequest(input, 'sk')
    expect(r.url).toContain('/v1/responses')
    expect((r.body as any).tools[0].type).toBe('web_search')
  })

  it('gemini: google_search tool with NO responseSchema — they do not compose', () => {
    const r = buildGeminiWebLookupRequest(input, 'k')
    expect((r.body as any).tools[0]).toHaveProperty('google_search')
    expect(JSON.stringify(r.body)).not.toContain('responseSchema')
  })
})

describe('printed_panel in every provider schema', () => {
  const cases = [
    ['anthropic', anthropicWireSchema],
    ['openai', openAiWireSchema],
    ['gemini', geminiWireSchema],
  ] as const
  for (const [name, transform] of cases) {
    it(`${name} describes the panel`, () => {
      const json = JSON.stringify(transform(VISION_WIRE_SCHEMA))
      expect(json).toContain('"printed_panel"')
      expect(json).toContain('"calories_kcal"')
    })
  }

  it('openai requires printed_panel on the item', () => {
    const item = collectNodes(openAiWireSchema(VISION_WIRE_SCHEMA)).find(
      (n) => isObj(n['properties']) && 'printed_panel' in (n['properties'] as Node),
    )
    expect(item?.['required']).toContain('printed_panel')
  })
})

describe('anthropicWireSchema stays inside the structured-output limits', () => {
  // Anthropic's documented limits: at most 16 union-typed and 24 optional parameters per schema, else a 400.
  const s = anthropicWireSchema(VISION_WIRE_SCHEMA)
  const nodes = collectNodes(s)
  const isUnion = (p: unknown) => isObj(p) && (Array.isArray(p['anyOf']) || Array.isArray(p['type']))
  let unions = 0
  let optional = 0
  for (const n of nodes) {
    if (!isObj(n['properties'])) continue
    const required = new Set((n['required'] as string[] | undefined) ?? [])
    for (const [k, p] of Object.entries(n['properties'] as Node)) {
      if (isUnion(p)) unions++
      if (!required.has(k)) optional++
    }
  }

  it('has at most 16 union-typed and 24 optional parameters', () => {
    expect(unions).toBeLessThanOrEqual(16)
    expect(optional).toBeLessThanOrEqual(24)
  })

  it("keeps the panel's calories required", () => {
    const per = nodes.find((n) => isObj(n['properties']) && 'calories_kcal' in (n['properties'] as Node))
    expect(per?.['required']).toContain('calories_kcal')
  })
})
