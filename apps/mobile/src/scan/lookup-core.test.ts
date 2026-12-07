import { describe, expect, it, vi } from 'vitest'
import { AMOUNT_ML, type IngredientRow, type WebLookupOption, type WebLookupResult } from '@nutai/core-schema'
import { autoApplyIndex, fitsOneItem, lookupCardView, lookupOnCheapest, lookupOutcomeText, lookupTargets, offersWebOptions, rowWithWebOption, usableWebLookup } from './lookup-core'

const opt = (over: Partial<WebLookupOption> = {}): WebLookupOption => ({
  label: 'Spicy Chicken Sandwich',
  serving_g: 232,
  serving_desc: '1 sandwich (232 g)',
  calories_kcal: 450,
  protein_g: 28,
  carbs_g: 45,
  fat_g: 19,
  fiber_g: 3,
  sodium_mg: 1650,
  ...over,
})

const result = (over: Partial<WebLookupResult> = {}): WebLookupResult => ({
  found: true,
  source_url: 'https://example.com/n',
  question: null,
  options: [opt()],
  ...over,
})

function row(over: Partial<IngredientRow> = {}): IngredientRow {
  return {
    id: 'r1',
    displayName: 'Grilled chicken breast',
    sourceFoodId: null,
    grams: 170,
    nutrientSnapshot: { kcal: 165, protein_g: 31, fat_g: 3.6, carbs_g: 0, fiber_g: 0, sugar_g: null, sodium_mg: 74 },
    origin: 'vision_model',
    gramPathway: 'model_guess',
    bandHalfPct: 0.2,
    isEstimate: true,
    assumptions: [],
    ...over,
  }
}

const A = opt({ label: 'A' })
const B = opt({ label: 'B' })
// 1800 kcal for 40 g of macros: kilojoules typed as kilocalories.
const KJ = opt({ label: 'KJ', serving_g: 232, calories_kcal: 1883, protein_g: 28, carbs_g: 45, fat_g: 19 })

describe('usableWebLookup', () => {
  it('keeps exact_index on the same option when an implausible option before it is dropped', () => {
    const r = usableWebLookup({ ...result({ options: [KJ, A, B] }), exact_index: 1 })!
    expect(r.options.map((o) => o.label)).toEqual(['A', 'B'])
    expect(r.exact_index).toBe(0)
  })

  it('clears exact_index when its option was dropped', () => {
    const r = usableWebLookup({ ...result({ options: [KJ, A] }), exact_index: 0 })!
    expect(r.exact_index).toBeNull()
  })

  it('clears an exact_index past the end', () => {
    const r = usableWebLookup({ ...result({ options: [A, B] }), exact_index: 5 })!
    expect(r.exact_index).toBeNull()
  })

  it('drops an option whose sugar exceeds its carbs', () => {
    const r = usableWebLookup(result({ options: [opt({ label: 'bad', carbs_g: 5, sugar_g: 20, calories_kcal: 450 }), A] }))!
    expect(r.options.map((o) => o.label)).toEqual(['A'])
  })

  it('accepts a reply from before the new fields', () => {
    const r = usableWebLookup({ found: true, source_url: null, question: null, options: [opt()] })!
    expect(r.options).toHaveLength(1)
    expect(r.exact_index).toBeNull()
  })

  it('a bad helper field falls back to null instead of failing the reply', () => {
    const base = result({ options: [A, B] })
    expect(usableWebLookup({ ...base, exact_index: -1 })!.exact_index).toBeNull()
    for (const pack_unit of ['l', 'mL', 'oz']) {
      expect(usableWebLookup(result({ options: [{ ...A, pack_amount: 1, pack_unit } as never] }))!.options[0]!.pack_unit).toBeNull()
    }
    expect(usableWebLookup(result({ options: [{ ...A, pack_amount: 0 }] }))!.options[0]!.pack_amount).toBeNull()
    const ml0 = usableWebLookup(result({ options: [{ ...A, serving_ml: 0 }] }))!.options[0]!
    expect(ml0.serving_ml).toBeNull()
    expect(ml0.serving_g).toBe(232)
  })

  it('returns null for found false or no plausible option', () => {
    expect(usableWebLookup({ found: false, source_url: null, question: null, options: [] })).toBeNull()
    expect(usableWebLookup(result({ options: [KJ] }))).toBeNull()
    expect(usableWebLookup('nope')).toBeNull()
  })
})

describe('autoApplyIndex', () => {
  const two = [opt({ label: 'A', pack_amount: 203, pack_unit: 'ml' }), opt({ label: 'B', pack_amount: 1000, pack_unit: 'ml' })]

  it('applies the only option, even with a question', () => {
    expect(autoApplyIndex(result({ question: 'Which one?' }), null)).toBe(0)
  })

  it('applies the exact option when its pack size is within 2 percent', () => {
    expect(autoApplyIndex(result({ options: two, exact_index: 0 }), { amount: 200, unit: 'ml' })).toBe(0)
  })

  it('does not apply a 1 L variant to a 200 ml pack', () => {
    expect(autoApplyIndex(result({ options: two, exact_index: 1 }), { amount: 200, unit: 'ml' })).toBeNull()
  })

  it('does not apply when the units differ', () => {
    const o = [opt({ pack_amount: 200, pack_unit: 'g' }), B]
    expect(autoApplyIndex(result({ options: o, exact_index: 0 }), { amount: 200, unit: 'ml' })).toBeNull()
  })

  it('applies the exact option when either pack size is unknown', () => {
    expect(autoApplyIndex(result({ options: [A, B], exact_index: 1 }), { amount: 200, unit: 'ml' })).toBe(1)
    expect(autoApplyIndex(result({ options: two, exact_index: 0 }), null)).toBe(0)
  })

  describe('a single option without a serving basis', () => {
    const bare = (over: Partial<WebLookupOption> = {}) =>
      result({ options: [opt({ serving_g: null, serving_ml: null, pack_amount: 1000, pack_unit: 'ml', ...over })] })
    it('does not apply a 1000 ml pack to a 200 ml scan', () => expect(autoApplyIndex(bare(), { amount: 200, unit: 'ml' })).toBeNull())
    it('applies when it has serving_ml', () => expect(autoApplyIndex(bare({ serving_ml: 100 }), { amount: 200, unit: 'ml' })).toBe(0))
    it('applies when either pack is unknown', () => {
      expect(autoApplyIndex(bare({ pack_amount: null, pack_unit: null }), { amount: 200, unit: 'ml' })).toBe(0)
      expect(autoApplyIndex(bare(), null)).toBe(0)
    })
    it('does not apply a g pack to an ml scan', () =>
      expect(autoApplyIndex(bare({ pack_amount: 200, pack_unit: 'g' }), { amount: 200, unit: 'ml' })).toBeNull())
  })

  it('returns null with several options and no exact_index', () => {
    expect(autoApplyIndex(result({ options: [A, B] }), null)).toBeNull()
    expect(autoApplyIndex(result({ options: [A, B], exact_index: null }), { amount: 200, unit: 'ml' })).toBeNull()
  })
})

describe('rowWithWebOption', () => {
  const juice = opt({
    label: 'Orange',
    serving_g: null,
    serving_ml: 100,
    serving_desc: 'per 100 ml',
    calories_kcal: 56,
    protein_g: 0,
    carbs_g: 13,
    fat_g: 0,
    fiber_g: null,
    sodium_mg: null,
    sugar_g: 13,
  })
  const kcal = (r: IngredientRow) => (r.nutrientSnapshot.kcal * r.grams) / 100
  const sugar = (r: IngredientRow) => (r.nutrientSnapshot.sugar_g! * r.grams) / 100

  it('per 100 ml on a 200 ml pack row: 112 kcal and 26 g sugar, still 208 g', () => {
    const r = rowWithWebOption(
      row({ displayName: 'Rawa Break Time Orange', grams: 208, gramPathway: 'packaged_exact', assumptions: [{ type: AMOUNT_ML, gPerMl: 1.04, userConfirmed: true }] }),
      juice,
      'https://rawa.qa/p',
    )
    expect(r.grams).toBe(208)
    expect(kcal(r)).toBeCloseTo(112, 6)
    expect(sugar(r)).toBeCloseTo(26, 6)
    expect(r.origin).toBe('web_lookup')
    expect(r.sourceUrl).toBe('https://rawa.qa/p')
  })

  it('keeps a typed amount', () => {
    const r = rowWithWebOption(row({ grams: 116, gramPathway: 'user_edited' }), opt(), null)
    expect(r.gramPathway).toBe('user_edited')
    expect(r.grams).toBe(116)
    expect(kcal(r)).toBeCloseTo(225, 6)
  })

  it('a per-ml option on a gram row uses the name density and becomes an ml row', () => {
    const r = rowWithWebOption(row({ displayName: 'Orange juice', grams: 150 }), { ...juice, serving_ml: 250 }, null)
    expect(r.grams).toBeCloseTo(260, 6)
    expect(r.assumptions.find((a) => a.type === AMOUNT_ML)?.gPerMl).toBe(1.04)
    expect(kcal(r)).toBeCloseTo(56, 6) // values are per the 250 ml serving
  })

  it('a per-ml option on a kept-gram row converts values but keeps it a gram row', () => {
    const r = rowWithWebOption(row({ displayName: 'Strawberry yogurt cup', grams: 150, gramPathway: 'packaged_exact' }), juice, null)
    expect(r.grams).toBe(150)
    expect(r.assumptions.some((a) => a.type === AMOUNT_ML)).toBe(false)
    // Priced at 1.0 g/ml: 56 kcal per 100 ml is 56 kcal per 100 g, so 150 g is 84 kcal.
    expect(kcal(r)).toBeCloseTo(84, 6)
  })

  it('an unnamed drink uses 1.0 g/ml, not the mixed-dish default', () => {
    const r = rowWithWebOption(row({ displayName: 'Energy drink', grams: 150 }), { ...juice, serving_ml: 250 }, null)
    expect(r.assumptions.find((a) => a.type === AMOUNT_ML)?.gPerMl).toBe(1)
    expect(r.grams).toBeCloseTo(250, 6)
  })

  it('a platter keeps the amount that was scanned: the published serving only converts the values', () => {
    // 85 g is one serving of three pinwheels; the photo showed a plate of about 900 g.
    const pinwheels = opt({ label: 'Pinwheels', serving_g: 85, calories_kcal: 230, protein_g: 9, carbs_g: 20, fat_g: 12, sugar_g: 2 })
    const r = rowWithWebOption(row({ displayName: 'Chicken wrap pinwheels', grams: 900 }), pinwheels, null)
    expect(r.grams).toBe(900)
    expect(kcal(r)).toBeCloseTo((230 / 85) * 900, 6)
    expect(r.origin).toBe('web_lookup')
  })

  it('a bite keeps its scanned amount too', () => {
    const r = rowWithWebOption(row({ grams: 40 }), opt(), null)
    expect(r.grams).toBe(40)
    expect(kcal(r)).toBeCloseTo((450 / 232) * 40, 6)
  })

  it('a row with no amount takes the published serving', () => {
    expect(rowWithWebOption(row({ grams: 0 }), opt(), null).grams).toBe(232)
  })

  it('a big drink keeps its scanned amount and stays a gram row', () => {
    const r = rowWithWebOption(row({ displayName: 'Orange juice', grams: 1000 }), { ...juice, serving_ml: 250 }, null)
    expect(r.grams).toBe(1000)
    expect(r.assumptions.some((a) => a.type === AMOUNT_ML)).toBe(false)
    expect(kcal(r)).toBeCloseTo((56 / 260) * 1000, 6) // 56 kcal per 250 ml, which weighs 260 g
  })

  it('per-serving grams behave as before', () => {
    const r = rowWithWebOption(row(), opt(), null)
    expect(r.grams).toBe(232)
    expect(kcal(r)).toBeCloseTo(450, 6)
    expect(r.isEstimate).toBe(false)
  })

  it('carries published sugar; unpublished sugar stays null', () => {
    expect(sugar(rowWithWebOption(row({ grams: 200 }), opt({ sugar_g: 9 }), null))).toBeCloseTo(9, 6) // about one serving: the row takes its 232 g
    expect(rowWithWebOption(row(), opt(), null).nutrientSnapshot.sugar_g).toBeNull()
  })
})

describe('picking a second web option', () => {
  const kcal = (r: IngredientRow) => (r.nutrientSnapshot.kcal * r.grams) / 100
  const small = opt({ label: 'Small', serving_g: 120, calories_kcal: 300 })
  const large = opt({ label: 'Large', serving_g: 260, calories_kcal: 650 })

  it('starts from the amount the scan gave, not from the first option\u2019s serving', () => {
    // The scan saw 100 g. A (85 g) is about one serving and is adopted; B's 250 g serving is far from 100 g.
    const a = rowWithWebOption(row({ grams: 100 }), opt({ label: 'A', serving_g: 85, calories_kcal: 200 }), null)
    expect(a.grams).toBe(85)
    const b = rowWithWebOption(a, opt({ label: 'B', serving_g: 250, calories_kcal: 600 }), null)
    expect(b.grams).toBe(100)
    expect(kcal(b)).toBeCloseTo((600 / 250) * 100, 6)
  })

  it('gives the same row whatever was picked before it', () => {
    const scanned = row({ grams: 200 })
    const pick = (r: IngredientRow, o: WebLookupOption) => rowWithWebOption(r, o, null)
    const aAlone = pick(scanned, small)
    const bAlone = pick(scanned, large)
    expect(pick(aAlone, large)).toEqual(bAlone)
    expect(pick(pick(aAlone, large), small)).toEqual(aAlone)
    expect(aAlone.grams).toBe(200)
    expect(bAlone.grams).toBe(260)
  })

  it('an amount typed after the first pick is the amount every later pick keeps', () => {
    const a = rowWithWebOption(row({ grams: 200 }), small, null)
    const typed = { ...a, grams: 500, gramPathway: 'user_edited' as const }
    const b = rowWithWebOption(typed, large, null)
    expect(b.grams).toBe(500)
    expect(kcal(b)).toBeCloseTo((650 / 260) * 500, 6)
  })

  it('an option with no serving weight is spread over the scanned amount each time', () => {
    const a = rowWithWebOption(row({ grams: 200 }), large, null)
    const bare = rowWithWebOption(a, opt({ serving_g: null, calories_kcal: 400 }), null)
    expect(bare.grams).toBe(200)
    expect(kcal(bare)).toBeCloseTo(400, 6)
  })
})

describe('fitsOneItem: an option with no serving weight prices one item', () => {
  const sandwich = opt({ serving_g: null, calories_kcal: 550 })
  // 250 kcal per 100 g: a 600 g platter of three is 1,500 kcal by the scan's own estimate.
  const scanned = (grams: number) => row({ grams, nutrientSnapshot: { kcal: 250, protein_g: 12, fat_g: 10, carbs_g: 25, fiber_g: null, sugar_g: null, sodium_mg: null } })

  it('is not applied by itself to a platter of three: one sandwich\u2019s calories would be logged for all of it', () => {
    expect(fitsOneItem(scanned(600), sandwich)).toBe(false)
    // A bite is as far from one item as a platter.
    expect(fitsOneItem(scanned(60), sandwich)).toBe(false)
  })

  it('is applied to a row the scan priced near one item', () => {
    expect(fitsOneItem(scanned(200), sandwich)).toBe(true)
  })

  it('an option with a serving weight always fits: its serving converts the values', () => {
    expect(fitsOneItem(scanned(600), opt({ serving_g: 200, calories_kcal: 550 }))).toBe(true)
    expect(fitsOneItem(scanned(600), opt({ serving_g: null, serving_ml: 250, calories_kcal: 550 }))).toBe(true)
  })

  it('a row with no energy of its own has nothing to disagree with', () => {
    expect(fitsOneItem(row({ grams: 0 }), sandwich)).toBe(true)
  })
})

describe('lookupOnCheapest', () => {
  const ok = { ok: true as const }
  const fail = (kind: string) => ({ ok: false as const, error: { kind } })
  const models = { cheapest: 'mini', chosen: 'big' }

  it('asks the cheapest model first and stops on success', async () => {
    const run = vi.fn().mockResolvedValue(ok)
    expect(await lookupOnCheapest(run, models)).toBe(ok)
    expect(run.mock.calls).toEqual([['mini']])
  })

  it.each(['model-unavailable', 'error-retryable'])('retries once on the chosen model after %s', async (kind) => {
    const run = vi.fn().mockResolvedValueOnce(fail(kind)).mockResolvedValueOnce(ok)
    expect(await lookupOnCheapest(run, models)).toBe(ok)
    expect(run.mock.calls).toEqual([['mini'], ['big']])
  })

  it.each(['schema-violation', 'offline', 'key-invalid', 'quota-exhausted'])('does not retry %s', async (kind) => {
    const run = vi.fn().mockResolvedValue(fail(kind))
    await lookupOnCheapest(run, models)
    expect(run).toHaveBeenCalledTimes(1)
  })

  it('does not retry when the chosen model is the cheapest', async () => {
    const run = vi.fn().mockResolvedValue(fail('model-unavailable'))
    await lookupOnCheapest(run, { cheapest: 'mini', chosen: 'mini' })
    expect(run).toHaveBeenCalledTimes(1)
  })

  describe('the provider\u2019s bad moment: a server error or a timeout', () => {
    const same = { cheapest: 'mini', chosen: 'mini' }
    const http = (status: number) => ({ ok: false as const, error: { kind: 'error-retryable', httpStatus: status } })

    it.each([[502, http(502)], [503, http(503)], ['timeout', fail('timeout-ambiguous')]] as const)('%s is tried once more, even when the chosen model is the cheapest', async (_what, failure) => {
      const run = vi.fn().mockResolvedValueOnce(failure).mockResolvedValueOnce(ok)
      expect(await lookupOnCheapest(run, same)).toBe(ok)
      expect(run.mock.calls).toEqual([['mini'], ['mini']])
    })

    it('the one retry goes to the chosen model', async () => {
      const run = vi.fn().mockResolvedValueOnce(http(502)).mockResolvedValueOnce(ok)
      await lookupOnCheapest(run, models)
      expect(run.mock.calls).toEqual([['mini'], ['big']])
    })

    it('a second failure is the answer: never a third request', async () => {
      const again = http(502)
      const run = vi.fn().mockResolvedValueOnce(http(502)).mockResolvedValueOnce(again).mockResolvedValue(ok)
      expect(await lookupOnCheapest(run, same)).toBe(again)
      expect(run).toHaveBeenCalledTimes(2)
    })

    it('a rate limit on the only model is not hammered', async () => {
      const run = vi.fn().mockResolvedValue(http(429))
      await lookupOnCheapest(run, same)
      expect(run).toHaveBeenCalledTimes(1)
    })
  })
})

describe('lookupCardView', () => {
  const v = (optionCount: number, appliedIndex: number | null | undefined, over: { hasQuestion?: boolean; reopened?: boolean } = {}) =>
    lookupCardView({ optionCount, hasQuestion: false, appliedIndex, reopened: false, ...over })

  it('a single auto-applied option shows not-right', () => expect(v(1, 0)).toBe('not-right'))
  it('reopened shows the full card', () => expect(v(1, 0, { reopened: true })).toBe('full'))
  it('several options with nothing applied show the full card', () => expect(v(3, null)).toBe('full'))
  it('a single option with nothing applied shows the full card', () => expect(v(1, undefined)).toBe('full'))
  it('no options shows nothing', () => expect(v(0, null)).toBe('none'))
  it('an auto-applied pick among several shows not-right', () => expect(v(3, 1)).toBe('not-right'))
  it('a question with nothing applied shows the full card', () => expect(v(1, null, { hasQuestion: true })).toBe('full'))
})

describe('offersWebOptions', () => {
  it('is true while options wait for a pick', () => {
    expect(offersWebOptions({ status: 'done', result: result({ options: [opt(), opt({ label: 'Other' })] }) })).toBe(true)
    expect(offersWebOptions({ status: 'done', result: result(), appliedIndex: null })).toBe(true)
  })
  it('is false once one is applied, and when there is nothing to pick', () => {
    expect(offersWebOptions({ status: 'done', result: result(), appliedIndex: 0 })).toBe(false)
    expect(offersWebOptions({ status: 'done', result: result({ options: [] }) })).toBe(false)
  })
  it('is false while the lookup runs, after it failed, and with no lookup', () => {
    expect(offersWebOptions({ status: 'running' })).toBe(false)
    expect(offersWebOptions({ status: 'failed' })).toBe(false)
    expect(offersWebOptions(undefined)).toBe(false)
  })
})

describe('lookupOutcomeText', () => {
  it('names the last brand lookup without its content', () => {
    expect(lookupOutcomeText(null)).toBe('Not used yet')
    expect(lookupOutcomeText({ status: 'done', appliedIndex: 0 })).toBe('Applied a match')
    expect(lookupOutcomeText({ status: 'done', appliedIndex: null })).toBe('Found options to choose from')
    expect(lookupOutcomeText({ status: 'done' })).toBe('Found options to choose from')
    expect(lookupOutcomeText({ status: 'failed' })).toBe('Found nothing')
    expect(lookupOutcomeText({ status: 'failed', code: 'LOOKUP-HTTP-429' })).toBe('Failed: LOOKUP-HTTP-429')
  })
})

describe('lookupTargets', () => {
  const item = (id: string, resolution: string) => ({ row: { id }, resolution })

  it("a fried item's oil row is never looked up and the next item keeps its own brand", () => {
    // Fried chicken plus a Coke: the pipeline adds item-0-oil between the two payload items.
    const items = [item('item-0', 'auto_accept'), item('item-0-oil', 'miss'), item('item-1', 'auto_accept')]
    const sources = [{ name: 'Fried chicken', brand: null }, { name: 'Coke', brand: 'Coca-Cola' }]
    const targets = lookupTargets(items, sources, 2)
    expect(targets).toHaveLength(1)
    expect(targets[0]!.item.row.id).toBe('item-1')
    expect(targets[0]!.source.brand).toBe('Coca-Cola')
  })

  it('looks up misses and branded items, at most the cap', () => {
    const items = [item('item-0', 'miss'), item('item-1', 'auto_accept'), item('item-2', 'miss')]
    const sources = [{ brand: null }, { brand: 'Heinz' }, { brand: null }]
    expect(lookupTargets(items, sources, 2).map((t) => t.item.row.id)).toEqual(['item-0', 'item-1'])
  })
})
