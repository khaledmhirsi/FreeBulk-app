import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { ScanResult } from '@nutai/pipeline'
import type { WebLookupResult } from '@nutai/core-schema'

/**
 * The orchestrator's lifecycle rules, with the device and the network
 * replaced by one-line stand-ins: which scan may write the screen, what a
 * failed fix leaves behind, and that a throw before the model call still
 * ends in a named failure.
 */

vi.mock('expo-image-manipulator', () => ({
  SaveFormat: { JPEG: 'jpeg' },
  ImageManipulator: {
    manipulate: (uri: string) => ({
      resize: () => undefined,
      release: () => undefined,
      renderAsync: async () => {
        if (uri.startsWith('bad')) throw new Error('cannot decode')
        return { release: () => undefined, saveAsync: async () => ({ base64: 'abc' }) }
      },
    }),
  },
}))
vi.mock('expo-file-system', () => ({ File: class { delete() {} } }))
vi.mock('../ocr/ocr', () => ({ recognizeText: async () => [] }))
vi.mock('../db/expo-adapter', () => ({ openNutritionDb: async () => ({}) }))
vi.mock('../db/portions', () => ({ loadFoodDb: async () => ({}) }))
const setting = vi.fn(async (key: string): Promise<string> => (key === 'provider' ? 'anthropic' : ''))
vi.mock('../data/repo', () => ({ setting: (key: string) => setting(key) }))
const loadCredential = vi.fn(async () => ({ apiKey: 'test' }))
vi.mock('../inference/credentials', () => ({ loadCredential: () => loadCredential() }))
const runScanWithFallback = vi.fn()
const runWebLookup = vi.fn()
vi.mock('../inference/pathA/client', () => ({
  runScanWithFallback: (...a: unknown[]) => runScanWithFallback(...a),
  runWebLookup: (...a: unknown[]) => runWebLookup(...a),
}))
const markDraft = vi.fn(async () => undefined)
const setDraftExtras = vi.fn(async (_photo: string, _extras: readonly string[]) => undefined)
const draftExtras = vi.fn(async (_photo: string): Promise<string[]> => [])
const discardCapture = vi.fn(async (_photo: string) => undefined)
const shrinkStored = vi.fn(async (_uris: readonly string[]) => undefined)
vi.mock('./capture', () => ({
  shrinkStored: (uris: readonly string[]) => shrinkStored(uris),
  storedPhotosSettled: async () => undefined,
  beginDraft: async () => 1,
  markDraft: (...a: unknown[]) => markDraft(...(a as [])),
  persistCapture: (uri: string) => uri,
  resolvePhoto: () => null,
  setDraftExtras: (photo: string, extras: readonly string[]) => setDraftExtras(photo, extras),
  draftExtras: (photo: string) => draftExtras(photo),
  discardCapture: (photo: string) => discardCapture(photo),
}))
const runPipeline = vi.fn()
vi.mock('@nutai/pipeline', async (orig) => ({ ...(await orig<typeof import('@nutai/pipeline')>()), runPipeline: (...a: unknown[]) => runPipeline(...a) }))

const { YOGHURT_SCAN_REPLY } = await import('./yoghurt-drink.fixture')
const { addLabelPhoto, canAddLabelPhoto, cancelLabelRead, describeMeal, discardScan, fixScan, lookupOther, retryLookup, retryScan, scanPhotoCount, showFailedScan, startScan } = await import('./orchestrator')
const { getPhase, removeRow, setPhase } = await import('./store')

const OFFLINE = { ok: false, error: { kind: 'offline', code: 'SCAN-OFFLINE', message: 'No connection to the provider.', retryable: true } }

function deferred<T>() {
  let resolve!: (v: T) => void
  const promise = new Promise<T>((r) => (resolve = r))
  return { promise, resolve }
}

const until = (check: () => boolean) => vi.waitFor(() => expect(check()).toBe(true))

const row = {
  id: 'item-0',
  displayName: 'Rice',
  sourceFoodId: null,
  grams: 250,
  nutrientSnapshot: { kcal: 130, protein_g: 2.7, fat_g: 0.3, carbs_g: 28, fiber_g: 0.4, sugar_g: 0, sodium_mg: 1 },
  origin: 'vision_model' as const,
  gramPathway: 'user_edited' as const,
  bandHalfPct: 0.2,
  isEstimate: true,
  assumptions: [],
}

function readyPhase(photoUri: string, webLookups = {}) {
  const result = {
    isFood: true,
    refusalReason: null,
    items: [{ row, resolution: 'miss', gramPathway: 'user_edited' }],
    meal: { id: 'meal-1', loggedAt: '', ingredients: [row], portionEatenFraction: 1, engineId: 'photo-scan', promptVersion: null, schemaVersion: null, clampFlags: [] },
    totals: {},
    mealBand: {},
    questions: [],
    clampFlags: [],
    zeroHitCount: 0,
  } as unknown as ScanResult
  return { kind: 'ready' as const, photoUri, result, bands: {}, meta: null, webLookups, mode: 'meal' as const }
}

beforeEach(() => {
  setPhase({ kind: 'idle' })
  runScanWithFallback.mockReset()
  runWebLookup.mockReset()
  markDraft.mockClear()
  setDraftExtras.mockClear()
  draftExtras.mockClear()
  discardCapture.mockClear()
  shrinkStored.mockClear()
  runPipeline.mockReset()
})

describe('scan lifecycle', () => {
  it('a 404 marks the draft failed, not queued', async () => {
    runScanWithFallback.mockResolvedValueOnce({
      ok: false,
      error: { kind: 'model-unavailable', code: 'SCAN-HTTP-404', message: 'That model is not available on your account.', retryable: false, httpStatus: 404 },
    })
    await startScan('m.jpg')
    expect(getPhase()).toMatchObject({ kind: 'failed', failureKind: 'model-unavailable' })
    expect(markDraft).toHaveBeenCalledWith('m.jpg', 'failed')
    expect(markDraft).not.toHaveBeenCalledWith('m.jpg', 'queued')
  })

  it('a saved model the provider retired falls back to the cheapest one', async () => {
    setting.mockImplementation(async (key: string) => (key === 'provider' ? 'google' : key === 'provider_model' ? 'gemini-2.0-flash-lite' : ''))
    runScanWithFallback.mockResolvedValueOnce(OFFLINE)
    try {
      await startScan('g.jpg')
    } finally {
      setting.mockImplementation(async (key: string) => (key === 'provider' ? 'anthropic' : ''))
    }
    expect(runScanWithFallback.mock.calls[0]![0]).toMatchObject({ provider: 'google', model: 'gemini-2.5-flash-lite' })
  })

  it('a discarded scan ends idle, its draft goes, and its late reply changes nothing', async () => {
    const a = deferred<unknown>()
    runScanWithFallback.mockReturnValueOnce(a.promise)
    const scan = startScan('a.jpg')
    await until(() => runScanWithFallback.mock.calls.length === 1)

    await discardScan('a.jpg')
    expect(getPhase()).toEqual({ kind: 'idle' })
    expect(discardCapture).toHaveBeenCalledWith('a.jpg')

    a.resolve(OFFLINE)
    await scan
    expect(getPhase()).toEqual({ kind: 'idle' })
  })

  it('discarding another draft from Home leaves the scan on screen running', async () => {
    const a = deferred<unknown>()
    runScanWithFallback.mockReturnValueOnce(a.promise)
    const scan = startScan('a.jpg')
    await until(() => runScanWithFallback.mock.calls.length === 1)

    await discardScan('old.jpg')
    expect(discardCapture).toHaveBeenCalledWith('old.jpg')
    a.resolve(OFFLINE)
    await scan
    expect(getPhase()).toMatchObject({ kind: 'failed', photoUri: 'a.jpg' })
  })

  it('a stale scan never replaces a newer one', async () => {
    const a = deferred<unknown>()
    const b = deferred<unknown>()
    runScanWithFallback.mockReturnValueOnce(a.promise).mockReturnValueOnce(b.promise)

    const scanA = startScan('a.jpg')
    await until(() => runScanWithFallback.mock.calls.length === 1)
    const scanB = startScan('b.jpg')
    await until(() => runScanWithFallback.mock.calls.length === 2)

    b.resolve(OFFLINE)
    await scanB
    a.resolve(OFFLINE)
    await scanA
    expect(getPhase()).toMatchObject({ kind: 'failed', photoUri: 'b.jpg' })
    // The replaced scan's draft says failed, so Home offers Try Again instead of a spinner for 48 h.
    expect(markDraft).toHaveBeenCalledWith('a.jpg', 'failed')
    expect(markDraft).not.toHaveBeenCalledWith('a.jpg', 'queued')
  })

  it('a replaced scan leaves the draft alone when the newer scan is of the same photo', async () => {
    const a = deferred<unknown>()
    const b = deferred<unknown>()
    runScanWithFallback.mockReturnValueOnce(a.promise).mockReturnValueOnce(b.promise)
    const scanA = startScan('same.jpg')
    await until(() => runScanWithFallback.mock.calls.length === 1)
    const scanB = startScan('same.jpg')
    await until(() => runScanWithFallback.mock.calls.length === 2)
    a.resolve(OFFLINE)
    await scanA
    expect(markDraft).not.toHaveBeenCalledWith('same.jpg', 'failed')
    b.resolve(OFFLINE)
    await scanB
  })

  it('a running scan never overwrites a failed meal opened from Home', async () => {
    const a = deferred<unknown>()
    runScanWithFallback.mockReturnValueOnce(a.promise)
    const scanA = startScan('a.jpg')
    await until(() => runScanWithFallback.mock.calls.length === 1)

    showFailedScan({ kind: 'failed', photoUri: 'old.jpg', code: 'SCAN-EARLIER-FAILED', message: 'Could not complete this scan.', canRetry: true })
    a.resolve(OFFLINE)
    await scanA
    expect(getPhase()).toMatchObject({ kind: 'failed', photoUri: 'old.jpg', code: 'SCAN-EARLIER-FAILED' })
  })

  it('a description that fails leaves the running scan in charge of its own spinner', async () => {
    const a = deferred<unknown>()
    runScanWithFallback.mockReturnValueOnce(a.promise)
    const scanA = startScan('a.jpg')
    await until(() => runScanWithFallback.mock.calls.length === 1)

    setting.mockResolvedValueOnce('none')
    expect(await describeMeal('rice and chicken', 'ai')).toMatchObject({ ok: false, code: 'DESCRIBE-NO-KEY' })
    a.resolve(OFFLINE)
    await scanA
    // Scan A is still the live one, so the spinner it showed ends in its own named failure.
    expect(getPhase()).toMatchObject({ kind: 'failed', photoUri: 'a.jpg', code: 'SCAN-OFFLINE' })
  })

  it('a throw after the reply arrived is a matching failure, never a key problem', async () => {
    runScanWithFallback.mockResolvedValueOnce({ ok: true, value: { raw: { items: [{}] }, inputTokens: 1, outputTokens: 1, costUsd: 0, promptVersion: 'test' } })
    // A result the panel step cannot walk: it throws after the pipeline returned.
    runPipeline.mockResolvedValueOnce({ ...readyPhase('x').result, items: null })
    await startScan('t.jpg')
    const p = getPhase()
    expect(p).toMatchObject({ kind: 'failed', code: 'MEAL-MATCH-CRASH', canRetry: true })
    expect(p.kind === 'failed' && p.failureKind).not.toBe('key-invalid')
  })

  it('a credential read that throws ends in a named failure', async () => {
    loadCredential.mockRejectedValueOnce(new Error('keystore cannot decrypt'))
    await startScan('c.jpg')
    expect(getPhase()).toMatchObject({ kind: 'failed', code: 'MEAL-SETUP-READ', canRetry: true, failureKind: 'key-invalid' })
  })

})

describe('fixScan', () => {
  it('a failed fix keeps the reviewed meal and says why', async () => {
    // A first scan of this photo, so Fix has the capture to re-ask about.
    runScanWithFallback.mockResolvedValueOnce(OFFLINE)
    await startScan('f.jpg')
    setPhase(readyPhase('f.jpg'))
    markDraft.mockClear()

    runScanWithFallback.mockResolvedValueOnce(OFFLINE)
    await fixScan('add the sauce')

    const phase = getPhase()
    expect(phase.kind).toBe('ready')
    if (phase.kind !== 'ready') return
    expect(phase.result.meal.ingredients[0]).toMatchObject({ id: 'item-0', grams: 250, gramPathway: 'user_edited' })
    expect(phase.fixFailure).toMatchObject({ code: 'SCAN-OFFLINE' })
    expect(markDraft).not.toHaveBeenCalledWith('f.jpg', 'queued')
    expect(markDraft).not.toHaveBeenCalledWith('f.jpg', 'failed')
  })
})

describe('a fix keeps the edits it was not asked to change', () => {
  const item0 = { ...YOGHURT_SCAN_REPLY.items[0]!, printed_panel: null }
  const reply = { ok: true, value: { raw: { ...YOGHURT_SCAN_REPLY, items: [item0] }, inputTokens: 1, outputTokens: 1, costUsd: 0, promptVersion: 'test' } }
  const drink = { ...row, displayName: item0.name }
  /** The reply re-estimated: the pipeline hands back 150 g and its own match. */
  const fresh = (): ScanResult => {
    const r = readyPhase('x').result
    const again = { ...drink, grams: 150, gramPathway: 'model_guess' as const }
    return { ...r, items: [{ ...r.items[0]!, row: again }], meal: { ...r.meal, id: 'meal-2', ingredients: [again] } }
  }
  const review = async (shown: typeof row & { sourceUrl?: string }) => {
    runScanWithFallback.mockResolvedValueOnce(OFFLINE)
    await startScan('k.jpg')
    const p = readyPhase('k.jpg')
    setPhase({ ...p, result: { ...p.result, items: [{ ...p.result.items[0]!, row: { ...drink, gramPathway: 'model_guess' } }], meal: { ...p.result.meal, ingredients: [shown] } } })
    runScanWithFallback.mockResolvedValueOnce(reply)
    runPipeline.mockResolvedValueOnce(fresh())
    runWebLookup.mockResolvedValue({ ok: false, error: { kind: 'offline', code: 'LOOKUP-OFFLINE' } })
  }
  const shownRow = () => {
    const p = getPhase()
    if (p.kind !== 'ready') throw new Error(p.kind)
    return p.result.meal.ingredients[0]!
  }

  it('a typed amount comes back as typed', async () => {
    await review({ ...drink, grams: 250, gramPathway: 'user_edited' })
    await fixScan('add the sauce')
    expect(shownRow()).toMatchObject({ grams: 250, gramPathway: 'user_edited' })
    // Not a kept food: this branded row is still looked up.
    await until(() => runWebLookup.mock.calls.length === 1)
  })

  it('published numbers the row already has stay, and no second lookup is paid for', async () => {
    await review({ ...drink, origin: 'web_lookup' as never, isEstimate: false, sourceUrl: 'https://example.com/n' })
    await fixScan('add the sauce')
    expect(shownRow()).toMatchObject({ origin: 'web_lookup', sourceUrl: 'https://example.com/n', isEstimate: false })
    await new Promise((r) => setTimeout(r, 0))
    expect(runWebLookup).not.toHaveBeenCalled()
  })
})

describe('a web lookup that failed', () => {
  const item0 = { ...YOGHURT_SCAN_REPLY.items[0]!, printed_panel: null }
  const reply = { ok: true, value: { raw: { ...YOGHURT_SCAN_REPLY, items: [item0] }, inputTokens: 1, outputTokens: 1, costUsd: 0, promptVersion: 'test' } }
  const found = {
    found: true,
    source_url: 'https://example.com/n',
    question: null,
    exact_index: null,
    options: [{ label: 'Protein yoghurt drink', serving_g: null, serving_ml: 100, serving_desc: 'per 100 ml', calories_kcal: 96, protein_g: 9, carbs_g: 10, fat_g: 2.2, fiber_g: null, sodium_mg: null }],
  }
  const BAD_GATEWAY = { ok: false, error: { kind: 'error-retryable', code: 'LOOKUP-HTTP-502', httpStatus: 502 } }
  const lookupOf = () => {
    const p = getPhase()
    if (p.kind !== 'ready') throw new Error(p.kind)
    return p.webLookups['item-0']
  }
  const scan = async () => {
    runScanWithFallback.mockResolvedValueOnce(reply)
    runPipeline.mockResolvedValueOnce(readyPhase('x').result)
    await startScan('w.jpg')
  }

  it('a 502 is tried once more by itself, and the row gets its published numbers', async () => {
    runWebLookup.mockResolvedValueOnce(BAD_GATEWAY).mockResolvedValueOnce({ ok: true, raw: found })
    await scan()
    await until(() => lookupOf()?.status === 'done')
    expect(runWebLookup).toHaveBeenCalledTimes(2)
  })

  it('Try Again asks again for the same product, brand and pack, and can succeed', async () => {
    runWebLookup.mockResolvedValue(BAD_GATEWAY)
    await scan()
    await until(() => lookupOf()?.status === 'failed')
    expect(lookupOf()).toEqual({ status: 'failed', code: 'LOOKUP-HTTP-502' })
    const first = runWebLookup.mock.calls[0]![1]

    runWebLookup.mockReset()
    runWebLookup.mockResolvedValueOnce({ ok: true, raw: found })
    await retryLookup('item-0')
    expect(lookupOf()).toMatchObject({ status: 'done', appliedIndex: 0 })
    expect(runWebLookup.mock.calls[0]![1]).toEqual(first)
    expect(first).toMatchObject({ itemName: item0.name, brand: 'Almarai', packAmount: { amount: 360, unit: 'ml' } })
  })

  it('Try Again does nothing for a row whose lookup did not fail', async () => {
    setPhase(readyPhase('o.jpg', { 'item-0': { status: 'running' } }))
    await retryLookup('item-0')
    await retryLookup('item-9')
    expect(runWebLookup).not.toHaveBeenCalled()
  })
})

describe('lookupOther', () => {
  const shown: WebLookupResult = {
    found: true,
    source_url: 'https://example.com',
    question: 'Which one was it?',
    exact_index: null,
    options: [
      { label: 'Cola', serving_g: 330, serving_desc: null, calories_kcal: 139, protein_g: 0, carbs_g: 35, fat_g: 0, fiber_g: null, sodium_mg: null },
      { label: 'Cola Zero', serving_g: 330, serving_desc: null, calories_kcal: 1, protein_g: 0, carbs_g: 0, fat_g: 0, fiber_g: null, sodium_mg: null },
    ],
  }

  it('a failed Other search keeps the earlier options', async () => {
    setPhase(readyPhase('o.jpg', { 'item-0': { status: 'done', result: shown, appliedIndex: null } }))
    runWebLookup.mockResolvedValueOnce({ ok: false, error: { kind: 'offline', code: 'LOOKUP-OFFLINE' } })
    await lookupOther('item-0', 'cola light')
    const phase = getPhase()
    if (phase.kind !== 'ready') throw new Error('not ready')
    expect(phase.webLookups['item-0']).toMatchObject({ status: 'done', result: shown, otherFailed: 'LOOKUP-OFFLINE' })
  })

  it('with no key, an Other search says so instead of doing nothing', async () => {
    setting.mockResolvedValueOnce('none')
    setPhase(readyPhase('o.jpg', { 'item-0': { status: 'done', result: shown, appliedIndex: null } }))
    await lookupOther('item-0', 'cola light')
    const phase = getPhase()
    if (phase.kind !== 'ready') throw new Error('not ready')
    expect(phase.webLookups['item-0']).toMatchObject({ status: 'done', otherFailed: 'LOOKUP-NO-KEY' })
    expect(runWebLookup).not.toHaveBeenCalled()
  })
})

describe('several photos and printed panels', () => {
  const item0 = YOGHURT_SCAN_REPLY.items[0]!
  const replyWith = (item: unknown) => ({
    ok: true,
    value: { raw: { ...YOGHURT_SCAN_REPLY, items: [item] }, inputTokens: 1, outputTokens: 1, costUsd: 0, promptVersion: 'test' },
  })
  const FAILING_PANEL = { ...item0.printed_panel, serving_g: 100, serving_ml: null, per_serving: { ...item0.printed_panel.per_serving, calories_kcal: 1600 } }

  beforeEach(() => {
    runScanWithFallback.mockResolvedValue(replyWith(item0))
    runPipeline.mockImplementation(async () => readyPhase('x').result)
    runWebLookup.mockResolvedValue({ ok: false, error: { kind: 'offline', code: 'LOOKUP-OFFLINE' } })
  })

  it('two photos go up in one request and the second is kept with the draft', async () => {
    await startScan(['a.jpg', 'b.jpg'])
    expect(runScanWithFallback.mock.calls[0]![0].imagesBase64).toHaveLength(2)
    expect(setDraftExtras).toHaveBeenCalledWith('a.jpg', ['b.jpg'])
  })

  it('the photos kept with the meal are shrunk once the scan has read them, and never one it could not read', async () => {
    await startScan(['a.jpg', 'bad-b.jpg', 'c.jpg'])
    expect(shrinkStored).toHaveBeenCalledTimes(1)
    expect(shrinkStored).toHaveBeenCalledWith(['a.jpg', 'c.jpg'])
  })

  it('a retry from Home sends the extra photos the draft remembers', async () => {
    draftExtras.mockResolvedValueOnce(['b.jpg'])
    await startScan('a.jpg')
    expect(runScanWithFallback.mock.calls[0]![0].imagesBase64).toHaveLength(2)
  })

  it('a failed draft from the old Nutrition Facts mode retries as a one-photo scan', async () => {
    showFailedScan({ kind: 'failed', photoUri: 'old-label.jpg', code: 'SCAN-EARLIER-FAILED', message: 'x', canRetry: true })
    await retryScan()
    expect(runScanWithFallback.mock.calls.at(-1)![0].imagesBase64).toHaveLength(1)
  })

  it('never sends more than four photos', async () => {
    await startScan(['1.jpg', '2.jpg', '3.jpg', '4.jpg', '5.jpg'])
    expect(runScanWithFallback.mock.calls[0]![0].imagesBase64).toHaveLength(4)
  })

  it('an extra photo that cannot be read is skipped', async () => {
    await startScan(['a.jpg', 'bad.jpg'])
    expect(runScanWithFallback.mock.calls[0]![0].imagesBase64).toHaveLength(1)
    expect(getPhase().kind).toBe('ready')
  })

  it('a passing panel makes the row a label row and no brand lookup runs', async () => {
    await startScan('a.jpg')
    const p = getPhase()
    expect(p.kind === 'ready' && p.result.meal.ingredients[0]!.origin).toBe('label_ocr')
    expect(p.kind === 'ready' && p.printed?.['item-0']?.label).toBe('applied')
    expect(runWebLookup).not.toHaveBeenCalled()
  })

  it('a panel that fails the checks falls back and the scan still ends ready', async () => {
    runScanWithFallback.mockResolvedValue(replyWith({ ...item0, printed_panel: FAILING_PANEL }))
    await startScan('a.jpg')
    const p = getPhase()
    expect(p.kind).toBe('ready')
    expect(p.kind === 'ready' && p.printed?.['item-0']?.label).toBe('unreadable')
    // The branded row kept its estimate, so the brand lookup still runs for it.
    expect(runWebLookup).toHaveBeenCalled()
  })
})

describe('a label photo added in review', () => {
  const item0 = YOGHURT_SCAN_REPLY.items[0]!
  const reply = (item: unknown, costUsd: number) => ({
    ok: true,
    value: { raw: { ...YOGHURT_SCAN_REPLY, items: [item] }, inputTokens: 1, outputTokens: 1, costUsd, promptVersion: 'test' },
  })
  const ready = () => {
    const p = getPhase()
    if (p.kind !== 'ready') throw new Error(`expected ready, got ${p.kind}`)
    return p
  }

  beforeEach(async () => {
    runPipeline.mockImplementation(async () => readyPhase('x').result)
    runWebLookup.mockResolvedValue({ ok: false, error: { kind: 'offline', code: 'LOOKUP-OFFLINE' } })
    // The first scan saw the brand but no printed table: the row is an estimate.
    runScanWithFallback.mockResolvedValueOnce(reply({ ...item0, printed_panel: null }, 0.01))
    await startScan('a.jpg')
    setDraftExtras.mockClear()
  })

  it('a reply with the panel turns that row into a label row, and the screen stays on review', async () => {
    const before = ready()
    expect(before.result.meal.ingredients[0]!.origin).not.toBe('label_ocr')
    expect(canAddLabelPhoto()).toBe(true)
    const kinds: string[] = []
    runScanWithFallback.mockImplementationOnce(async () => {
      kinds.push(getPhase().kind)
      return reply(item0, 0.02)
    })
    await addLabelPhoto('item-0', 'label.jpg')
    expect(runScanWithFallback.mock.calls[1]![0].imagesBase64).toHaveLength(2)
    expect(kinds).toEqual(['ready'])
    const p = ready()
    expect(p.result.meal.ingredients[0]!.origin).toBe('label_ocr')
    expect(p.printed?.['item-0']?.label).toBe('applied')
    expect(setDraftExtras).toHaveBeenCalledWith('a.jpg', ['label.jpg'])
    // The label photo stays with the meal, so it is stored small too.
    expect(shrinkStored).toHaveBeenLastCalledWith(['label.jpg'])
    expect(p.meta!.costUsd).toBeCloseTo(0.03, 10)
  })

  describe('Cancel while the label is being read', () => {
    it('puts the note back at once, and the reply that arrives later changes nothing but the bill', async () => {
      const row0 = ready().result.meal.ingredients[0]
      const note = ready().printed?.['item-0']?.label
      const late = deferred<unknown>()
      runScanWithFallback.mockReturnValueOnce(late.promise)
      const read = addLabelPhoto('item-0', 'label.jpg')
      await until(() => runScanWithFallback.mock.calls.length === 2)
      expect(ready().printed?.['item-0']?.label).toBe('reading')

      cancelLabelRead('item-0')
      expect(ready().printed?.['item-0']?.label).toBe(note)

      late.resolve(reply(item0, 0.02))
      await read
      const p = ready()
      expect(p.result.meal.ingredients[0]).toBe(row0)
      expect(p.printed?.['item-0']?.label).toBe(note)
      expect(p.fixFailure).toBeUndefined()
      // The request was sent, so it is on the meal's bill; its photo is not kept.
      expect(p.meta!.costUsd).toBeCloseTo(0.03, 10)
      expect(scanPhotoCount('a.jpg')).toBe(1)
    })

    it('a request that fails after Cancel shows no failure notice', async () => {
      const late = deferred<unknown>()
      runScanWithFallback.mockReturnValueOnce(late.promise)
      const read = addLabelPhoto('item-0', 'label.jpg')
      await until(() => runScanWithFallback.mock.calls.length === 2)
      cancelLabelRead('item-0')
      late.resolve(OFFLINE)
      await read
      expect(ready().fixFailure).toBeUndefined()
    })

    it('a second read can start after Cancel, and only its reply counts', async () => {
      const first = deferred<unknown>()
      runScanWithFallback.mockReturnValueOnce(first.promise)
      const one = addLabelPhoto('item-0', 'label.jpg')
      await until(() => runScanWithFallback.mock.calls.length === 2)
      cancelLabelRead('item-0')

      runScanWithFallback.mockResolvedValueOnce(reply(item0, 0.02))
      await addLabelPhoto('item-0', 'label-2.jpg')
      expect(ready().printed?.['item-0']?.label).toBe('applied')
      const applied = ready().result.meal.ingredients[0]

      first.resolve(reply({ ...item0, printed_panel: null }, 0.02))
      await one
      expect(ready().printed?.['item-0']?.label).toBe('applied')
      expect(ready().result.meal.ingredients[0]).toBe(applied)
    })

    it('does nothing for a row that is not being read', () => {
      const before = ready()
      cancelLabelRead('item-0')
      cancelLabelRead('item-9')
      expect(getPhase()).toBe(before)
    })
  })

  it('a reply with no panel leaves the row and says the label was unreadable', async () => {
    const row0 = ready().result.meal.ingredients[0]
    runScanWithFallback.mockResolvedValueOnce(reply({ ...item0, printed_panel: null }, 0.02))
    await addLabelPhoto('item-0', 'label.jpg')
    expect(ready().result.meal.ingredients[0]).toBe(row0)
    expect(ready().printed?.['item-0']?.label).toBe('unreadable')
  })

  it('a failed request keeps the row, puts the note back and says why; the photo leaves the scan', async () => {
    const row0 = ready().result.meal.ingredients[0]
    const note = ready().printed?.['item-0']?.label
    runScanWithFallback.mockResolvedValueOnce(OFFLINE)
    await addLabelPhoto('item-0', 'label.jpg')
    const p = ready()
    expect(p.result.meal.ingredients[0]).toBe(row0)
    expect(p.fixFailure).toMatchObject({ code: 'SCAN-OFFLINE', via: 'label' })
    expect(p.printed?.['item-0']?.label).toBe(note)
    expect(scanPhotoCount('a.jpg')).toBe(1)
    expect(setDraftExtras).toHaveBeenLastCalledWith('a.jpg', [])
  })

  it('after two failed tries on a two-photo scan a label photo is still offered', async () => {
    runScanWithFallback.mockResolvedValueOnce(reply({ ...item0, printed_panel: null }, 0))
    await startScan(['a.jpg', 'b.jpg'])
    runScanWithFallback.mockResolvedValueOnce(OFFLINE)
    await addLabelPhoto('item-0', 'l1.jpg')
    runScanWithFallback.mockResolvedValueOnce(reply({ ...item0, printed_panel: null }, 0))
    await addLabelPhoto('item-0', 'l2.jpg')
    expect(scanPhotoCount('a.jpg')).toBe(2)
    expect(canAddLabelPhoto()).toBe(true)
    expect(setDraftExtras).toHaveBeenLastCalledWith('a.jpg', ['b.jpg'])
  })

  it('a second label photo on a row already reading sends no second request', async () => {
    const d = deferred<unknown>()
    runScanWithFallback.mockReturnValueOnce(d.promise)
    const first = addLabelPhoto('item-0', 'l1.jpg')
    await until(() => runScanWithFallback.mock.calls.length === 2)
    await addLabelPhoto('item-0', 'l2.jpg')
    expect(runScanWithFallback).toHaveBeenCalledTimes(2)
    d.resolve(reply(item0, 0))
    await first
    expect(ready().printed?.['item-0']?.label).toBe('applied')
  })

  it('a meal replaced after the photo is prepared sends no request', async () => {
    setDraftExtras.mockImplementationOnce(async () => {
      const p = ready()
      setPhase({ ...p, result: { ...p.result, meal: { ...p.result.meal, id: 'meal-2' } } })
    })
    await addLabelPhoto('item-0', 'label.jpg')
    expect(runScanWithFallback).toHaveBeenCalledTimes(1)
    expect(scanPhotoCount('a.jpg')).toBe(1)
  })

  it('a row removed while its label is read stays removed, and no note is left reading', async () => {
    const d = deferred<unknown>()
    runScanWithFallback.mockReturnValueOnce(d.promise)
    const adding = addLabelPhoto('item-0', 'label.jpg')
    await until(() => runScanWithFallback.mock.calls.length === 2)
    removeRow('item-0')
    d.resolve(reply(item0, 0))
    await adding
    const p = ready()
    expect(p.result.meal.ingredients.some((r) => r.id === 'item-0')).toBe(false)
    expect(Object.values(p.printed ?? {}).some((f) => f.label === 'reading')).toBe(false)
    expect(scanPhotoCount('a.jpg')).toBe(1)
  })

  it('a failed Fix started during a read leaves no reading note', async () => {
    const d = deferred<unknown>()
    runScanWithFallback.mockReturnValueOnce(d.promise)
    const adding = addLabelPhoto('item-0', 'label.jpg')
    await until(() => runScanWithFallback.mock.calls.length === 2)
    expect(ready().printed?.['item-0']?.label).toBe('reading')
    runScanWithFallback.mockResolvedValueOnce(OFFLINE)
    await fixScan('add the sauce')
    expect(ready().fixFailure).toMatchObject({ code: 'SCAN-OFFLINE' })
    expect(ready().printed?.['item-0']?.label).toBeNull()
    d.resolve(reply({ ...item0, printed_panel: null }, 0))
    await adding
  })

  it('a reply after the review was left writes nothing', async () => {
    const d = deferred<unknown>()
    runScanWithFallback.mockReturnValueOnce(d.promise)
    const adding = addLabelPhoto('item-0', 'label.jpg')
    await until(() => runScanWithFallback.mock.calls.length === 2)
    setPhase({ kind: 'idle' })
    d.resolve(reply(item0, 0.02))
    await adding
    expect(getPhase()).toEqual({ kind: 'idle' })
  })

  it('two calls started at three photos stop at four', async () => {
    runScanWithFallback.mockResolvedValueOnce(reply({ ...item0, printed_panel: null }, 0))
    await startScan(['a.jpg', '2.jpg', '3.jpg'])
    runScanWithFallback.mockResolvedValue(reply(item0, 0))
    await Promise.all([addLabelPhoto('item-0', 'l1.jpg'), addLabelPhoto('item-0', 'l2.jpg')])
    expect(scanPhotoCount('a.jpg')).toBe(4)
  })

  it('a panel on another product in the reply is not attached to this row', async () => {
    const base = readyPhase('x').result
    const row1 = { ...base.meal.ingredients[0]!, id: 'item-1', displayName: 'Yoghurt drink' }
    runPipeline.mockImplementation(async () => ({
      ...base,
      items: [...base.items, { ...base.items[0]!, row: row1 }],
      meal: { ...base.meal, ingredients: [...base.meal.ingredients, row1] },
    }))
    const cookies = { ...item0, name: 'Oat cookies', brand: 'Bakeco', printed_panel: null }
    runScanWithFallback.mockResolvedValueOnce({ ...reply(null, 0), value: { ...reply(null, 0).value, raw: { ...YOGHURT_SCAN_REPLY, items: [cookies, { ...item0, printed_panel: null }] } } })
    await startScan('a.jpg')
    const row0 = ready().result.meal.ingredients[0]
    runScanWithFallback.mockResolvedValueOnce({ ...reply(null, 0), value: { ...reply(null, 0).value, raw: { ...YOGHURT_SCAN_REPLY, items: [cookies, item0] } } })
    await addLabelPhoto('item-0', 'label.jpg')
    expect(ready().result.meal.ingredients[0]).toBe(row0)
    expect(ready().printed?.['item-0']?.label).toBe('unreadable')
  })

  it('is not offered for a described meal or a scan with four photos', async () => {
    setPhase({ ...ready(), mode: 'text' })
    expect(canAddLabelPhoto()).toBe(false)
    runScanWithFallback.mockResolvedValueOnce(reply(item0, 0))
    await startScan(['1.jpg', '2.jpg', '3.jpg', '4.jpg'])
    expect(getPhase().kind).toBe('ready')
    expect(canAddLabelPhoto()).toBe(false)
  })
})
