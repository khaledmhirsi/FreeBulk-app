import { describe, expect, it, vi } from 'vitest'
import { PROVIDER_MODELS, modelOrCheapest } from '@nutai/prompt'
import { activeAfterRemove, failureInBody, isHeaderSafe, normalizeKey, saveVerified, validateWithModelFallback } from './credential-core'
import type { ValidationResult } from './pathA/validate'

const err = (kind: 'model-unavailable' | 'key-invalid'): ValidationResult => ({
  ok: false,
  error: { kind, code: 'KEYCHECK-HTTP-404', message: 'x', retryable: false },
  detail: 'd',
})
const pass = (modelId: string): ValidationResult => ({ ok: true, usedShape: 'query-param', modelId })

describe('normalizeKey', () => {
  it('strips wrapping quotes and inner whitespace', () => {
    expect(normalizeKey('  "sk-ant-abc\n def"  ')).toBe('sk-ant-abcdef')
    expect(normalizeKey('“AIzaSyXYZ”')).toBe('AIzaSyXYZ')
  })
  it('leaves a clean key alone', () => expect(normalizeKey('sk-ant-abc_123-x')).toBe('sk-ant-abc_123-x'))
  it('flags a key a header cannot carry', () => {
    expect(isHeaderSafe('sk-ant-abc')).toBe(true)
    expect(isHeaderSafe('sk-ant-é')).toBe(false)
  })
})

describe('failureInBody', () => {
  it('reads the account problem out of the body', () => {
    expect(failureInBody('{"error":{"status":"INVALID_ARGUMENT","details":[{"reason":"API_KEY_INVALID"}]}}')).toBe('key-invalid')
    expect(failureInBody('API key not valid. Please pass a valid API key.')).toBe('key-invalid')
    expect(failureInBody('{"error":{"code":"insufficient_quota"}}')).toBe('quota-exhausted')
    expect(failureInBody('Your credit balance is too low to access the API')).toBe('quota-exhausted')
    expect(failureInBody('{"error":"schema not supported"}')).toBeNull()
  })
})

describe('validateWithModelFallback', () => {
  const models = PROVIDER_MODELS.google
  it('a key whose cheapest model 404s is accepted with the next model', async () => {
    const validate = vi.fn(async (id: string) => (id === models[0]!.id ? err('model-unavailable') : pass(id)))
    const res = await validateWithModelFallback(models, validate)
    expect(res).toEqual({ ok: true, usedShape: 'query-param', modelId: models[1]!.id })
    expect(validate).toHaveBeenCalledTimes(2)
  })
  it('stops at a bad key without trying the next model', async () => {
    const validate = vi.fn(async () => err('key-invalid'))
    const res = await validateWithModelFallback(models, validate)
    expect(res.ok).toBe(false)
    expect(validate).toHaveBeenCalledTimes(1)
  })
  it('reports the first failure when every model is unavailable', async () => {
    const res = await validateWithModelFallback(models, async () => err('model-unavailable'))
    expect(!res.ok && res.error.kind).toBe('model-unavailable')
  })
})

describe('saveVerified', () => {
  it('reports a Keychain failure', async () => {
    const res = await saveVerified(async () => {
      throw new Error('keychain locked: sk-secret')
    })
    expect(res).toEqual({ ok: false, error: 'The key works but could not be saved on this phone. Try again.' })
  })
  it('passes on success', async () => expect(await saveVerified(async () => undefined)).toEqual({ ok: true }))
})

describe('activeAfterRemove', () => {
  it('falls back to a provider that still has a key', () => {
    expect(activeAfterRemove(['anthropic', 'openai'], 'openai')).toBe('anthropic')
  })
  it('is none when no key is left', () => expect(activeAfterRemove(['openai'], 'openai')).toBe('none'))
})

describe('modelOrCheapest', () => {
  it('keeps a saved model that is still offered', () => expect(modelOrCheapest('google', 'gemini-3.1-flash-lite')).toBe('gemini-3.1-flash-lite'))
  it('replaces a retired or empty saved model with the cheapest', () => {
    expect(modelOrCheapest('google', 'gemini-2.0-flash-lite')).toBe('gemini-2.5-flash-lite')
    expect(modelOrCheapest('google', 'gemini-2.5-pro')).toBe('gemini-2.5-flash-lite')
    expect(modelOrCheapest('anthropic', '')).toBe('claude-haiku-4-5-20251001')
  })
})
