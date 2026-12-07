import { beforeEach, describe, expect, it } from 'vitest'
import { computeBand, SEEDED_BASELINES } from '@nutai/confidence'
import { AMOUNT_ML, SCHEMA_VERSION, type Item, type VisionPayload } from '@nutai/core-schema'
import { NUTRITION_FTS_SCHEMA, NUTRITION_SCHEMA, type DbAdapter } from '@nutai/db-adapter'
import { openMemoryDb } from '@nutai/db-adapter/node'
import type { PersonalPriors } from '@nutai/gram-engine'
import { recomputeTotals } from '@nutai/totals'
import { makeFoodDb, payloadIssues, recomputeAfterEdit, runPipeline, validatePayload } from './index.js'

/**
 * END-TO-END: a model payload becomes a logged meal.
 *
 * Every one of the ten packages participates. The database is real SQLite with a
 * real FTS5 index. Nothing is mocked except the model call itself, which is the
 * one stage this pipeline deliberately does not own.
 */

const NOW = 1_753_900_000_000

function item(over: Partial<Item> = {}): Item {
  return {
    name: 'Grilled chicken breast',
    brand: null,
    canonical_food_key: 'chicken breast, grilled',
    food_form: 'flat',
    qualitative_size: 'medium',
    weight_basis: 'cooked',
    model_gram_estimate: 170,
    identification_confidence: 0.9,
    portion_confidence: 0.6,
    uncertainty_reason: 'none',
    visible_reference_objects: [],
    container: null,
    cooking_method_cues: ['grill_marks'],
    is_beverage: false,
    beverage_category: null,
    legible_label_text: null,
    stated_assumptions: [],
    clarifying_questions: [],
    fallback_macros_at_estimate: {
      calories_kcal: 280, protein_g: 53, carbs_g: 0, fat_g: 6, fiber_g: 0, sodium_mg: 130,
    },
    ...over,
  }
}

function payload(items: Item[]): VisionPayload {
  return {
    schema_version: SCHEMA_VERSION,
    is_food: true,
    refusal_reason: null,
    items,
    meal_overall: {
      identification_confidence: 0.9,
      portion_confidence: 0.6,
      assumptions: [],
      clarifying_questions: [],
    },
  }
}

const priors: PersonalPriors = { get: () => null, containers: new Map() }
const foodDb = makeFoodDb(new Map([['1', { medium: 172, per_unit: 172 }], ['3', { per_unit: 118 }]]))

let db: DbAdapter

beforeEach(async () => {
  db = openMemoryDb()
  await db.exec(NUTRITION_SCHEMA)
  await db.exec(NUTRITION_FTS_SCHEMA)

  const rows: Array<[number, string, string, string | null, number, number, number, number, string | null]> = [
    [1, 'fdc_sr_legacy', 'Chicken, broilers or fryers, breast, meat only, cooked, grilled', 'grilled', 165, 31, 3.6, 0, null],
    [2, 'fdc_sr_legacy', 'Rice, white, long-grain, regular, cooked', 'boiled', 130, 2.7, 0.3, 28, null],
    [3, 'fdc_sr_legacy', 'Bananas, raw', 'raw', 89, 1.1, 0.3, 23, null],
    [4, 'fdc_branded', 'Chewy Granola Bar', null, 400, 6, 14, 62, '0012345678905'],
  ]
  for (const [id, source, name, prep, kcal, p, f, c, barcode] of rows) {
    await db.run(
      `INSERT INTO foods (id,source,name,prep_facet,energy_kcal,protein_g,fat_g,carb_g,barcode,
                          serving_size_g,license,basis_confidence,completeness_score,popularity_rank)
       VALUES (?,?,?,?,?,?,?,?,?,?,'CC0','high',0.95,?)`,
      [id, source, name, prep, kcal, p, f, c, barcode, barcode ? 40 : null, id * 10],
    )
    await db.run('INSERT INTO food_fts (rowid,name,brand,synonyms) VALUES (?,?,?,?)', [id, name, '', ''])
  }
})

const deps = () => ({ db, priors, baselines: SEEDED_BASELINES, path: 'cloud' as const, now: NOW })

describe('the happy path', () => {
  it('turns a photo payload into a logged meal with a real database row', async () => {
    const r = await runPipeline(payload([item()]), deps(), foodDb)
    expect(r).not.toBeNull()
    expect(r!.isFood).toBe(true)
    expect(r!.items).toHaveLength(1)

    const only = r!.items[0]!
    expect(only.resolution).not.toBe('miss')
    // The snapshot came from the DATABASE row, not the model's guess.
    expect(only.row.nutrientSnapshot.kcal).toBe(165)
    expect(only.row.isEstimate).toBe(false)
    expect(only.row.sourceFoodId).toBe('1')
  })

  it('shows displayed calories that are reproducible from the displayed macros', async () => {
    const r = await runPipeline(payload([item()]), deps(), foodDb)
    const t = r!.totals
    expect(t.kcal).toBe(Math.round(4 * t.protein_g + 4 * t.carbs_g + 9 * t.fat_g))
  })

  it('attaches an honest band, never a bare number', async () => {
    const r = await runPipeline(payload([item()]), deps(), foodDb)
    expect(r!.mealBand.halfPct).toBeGreaterThan(0)
    expect(r!.items[0]!.band.tier).toBeTruthy()
  })

  it('logs a banana in one tap with no highlighted question beyond the portion chip', async () => {
    const r = await runPipeline(
      payload([item({
        name: 'Banana', canonical_food_key: 'bananas, raw', food_form: 'discrete',
        qualitative_size: 'count:1', model_gram_estimate: 118, portion_confidence: 0.9,
        cooking_method_cues: ['none_visible'],
      })]),
      deps(), foodDb,
    )
    const highlighted = r!.questions.filter((q) => q.state === 'highlighted')
    expect(highlighted.length).toBeLessThanOrEqual(1)
  })
})

describe('the model never owns a number the user sees', () => {
  it('discards the model macros entirely when the database resolves', async () => {
    // The model claimed 280 kcal at 170 g. The database says 165 kcal/100 g.
    const r = await runPipeline(payload([item()]), deps(), foodDb)
    const row = r!.items[0]!.row
    const kcal = (row.nutrientSnapshot.kcal * row.grams) / 100
    // 165 * 1.72 = 283.8 from the DB pathway, not the model's flat 280.
    expect(row.nutrientSnapshot.kcal).toBe(165)
    expect(kcal).not.toBeCloseTo(280, 1)
  })

  it('never lets a 27-million-calorie payload reach the totals', async () => {
    const r = await runPipeline(
      payload([item({
        fallback_macros_at_estimate: {
          calories_kcal: 27_000_000, protein_g: 10, carbs_g: 15, fat_g: 28, fiber_g: 3, sodium_mg: 600,
        },
      })]),
      deps(), foodDb,
    )
    expect(r!.clampFlags.some((f) => f.kind === 'macro_arithmetic_mismatch')).toBe(true)
    expect(r!.totals.kcal).toBeLessThan(5000)
    expect(JSON.stringify(r!.totals)).not.toContain('27000000')
  })

  it('demotes an absurd gram estimate to the remaining ladder tiers', async () => {
    const r = await runPipeline(
      payload([item({ model_gram_estimate: 45_000 })]), deps(), foodDb,
    )
    expect(r!.clampFlags.some((f) => f.kind === 'grams_out_of_bounds')).toBe(true)
    expect(r!.items[0]!.row.grams).toBeLessThanOrEqual(3000)
  })
})

describe('the miss path is honest rather than silent', () => {
  it('flags an unresolvable food as an AI estimate and still logs it', async () => {
    const r = await runPipeline(
      payload([item({ name: 'Zorblax stew', canonical_food_key: 'zorblaxqq' })]),
      deps(), foodDb,
    )
    const only = r!.items[0]!
    expect(only.resolution).toBe('miss')
    expect(only.row.isEstimate).toBe(true)
    expect(r!.zeroHitCount).toBe(1)
    // It still produces a usable number from the model's fallback macros.
    expect(r!.totals.kcal).toBeGreaterThan(0)
  })

  it('converts the model’s at-estimate macros to a per-100g snapshot correctly', async () => {
    const r = await runPipeline(
      payload([item({
        canonical_food_key: 'zorblaxqq', model_gram_estimate: 200,
        fallback_macros_at_estimate: {
          calories_kcal: 400, protein_g: 20, carbs_g: 40, fat_g: 13.33, fiber_g: null, sodium_mg: null,
        },
      })]),
      deps(), foodDb,
    )
    const row = r!.items[0]!.row
    // 400 kcal at 200 g -> 200 kcal per 100 g.
    expect(row.nutrientSnapshot.kcal).toBeCloseTo(200, 1)
    // Round-trips back to the original absolute figure.
    expect((row.nutrientSnapshot.kcal * row.grams) / 100).toBeCloseTo(400, 1)
    // A null micronutrient stays null — never a fabricated zero.
    expect(row.nutrientSnapshot.fiber_g).toBeNull()
  })
})

describe('a miss row with a zero gram estimate', () => {
  it('is priced at the row grams, not zeroed', async () => {
    const r = (await runPipeline(
      payload([item({
        name: 'Zzyzx bar', canonical_food_key: 'zzyzx qqqq', model_gram_estimate: 0, pack_net_amount: 500, pack_net_unit: 'g',
        fallback_macros_at_estimate: { calories_kcal: 110, protein_g: 5, carbs_g: 10, fat_g: 4, fiber_g: 0, sodium_mg: 0 },
      })]),
      deps(), foodDb,
    ))!
    const row = r.items[0]!.row
    expect(row.grams).toBe(500)
    expect((row.nutrientSnapshot.kcal * row.grams) / 100).toBeCloseTo(110)
  })
})

describe('barcode short-circuit', () => {
  it('resolves deterministically and skips estimation entirely', async () => {
    const r = await runPipeline(
      payload([item({ name: 'Granola bar', canonical_food_key: 'granola bar', legible_label_text: 'Serving 40g' })]),
      { ...deps(), barcode: '012345678905' },
      foodDb,
    )
    const only = r!.items[0]!
    expect(only.resolution).toBe('barcode')
    expect(only.row.gramPathway).toBe('packaged_exact')
    expect(only.row.grams).toBe(40)
    expect(only.band.halfPct).toBeLessThan(0.05)
  })
})

describe('the oil correction moves fat, not just mass', () => {
  it('pushes a synthetic oil row so the fat macro actually changes', async () => {
    const plain = await runPipeline(
      payload([item({ canonical_food_key: 'zorblaxqq', cooking_method_cues: [] })]), deps(), foodDb,
    )
    const fried = await runPipeline(
      payload([item({ canonical_food_key: 'zorblaxqq', cooking_method_cues: ['deep_fried_color'] })]),
      deps(), foodDb,
    )
    expect(fried!.items.length).toBeGreaterThan(plain!.items.length)
    const oilRow = fried!.items.find((i) => i.row.origin === 'assumption_filler')
    expect(oilRow).toBeDefined()
    expect(fried!.totals.fat_g).toBeGreaterThan(plain!.totals.fat_g)
  })
})

describe('numbers from the model are counted once and bounded', () => {
  it('oil mass is counted once', async () => {
    const fries = (cues: Item['cooking_method_cues']) =>
      payload([item({ name: 'Fries', canonical_food_key: 'french fries zorblaxqq', model_gram_estimate: 150, cooking_method_cues: cues })])
    const plain = (await runPipeline(fries([]), deps(), foodDb))!
    const fried = (await runPipeline(fries(['deep_fried_color']), deps(), foodDb))!
    const itemGrams = plain.items[0]!.row.grams
    const oilGrams = fried.items.find((i) => i.row.id === 'item-0-oil')!.row.grams
    expect(oilGrams).toBeGreaterThan(0)
    expect(fried.meal.ingredients.reduce((s, r) => s + r.grams, 0)).toBeCloseTo(itemGrams + oilGrams)
  })

  it('a miss with negative or absurd fallback macros never logs negative or >3000 kcal', async () => {
    const miss = (over: Partial<Item>) =>
      runPipeline(payload([item({ name: 'Zorblax stew', canonical_food_key: 'zorblaxqq', ...over })]), deps(), foodDb)
    const cases: Array<Partial<Item>> = [
      { fallback_macros_at_estimate: { calories_kcal: 150, protein_g: 20, carbs_g: 40, fat_g: -10, fiber_g: -3, sodium_mg: -50 } },
      { model_gram_estimate: 2_500, fallback_macros_at_estimate: { calories_kcal: 25_000, protein_g: 0, carbs_g: 0, fat_g: 2_778, fiber_g: 0, sodium_mg: 0 } },
      { model_gram_estimate: 200, fallback_macros_at_estimate: { calories_kcal: 50_000, protein_g: 0, carbs_g: 0, fat_g: 5_555, fiber_g: 0, sodium_mg: 0 } },
      { model_gram_estimate: 5_000, fallback_macros_at_estimate: { calories_kcal: 6_500, protein_g: 0, carbs_g: 0, fat_g: 722, fiber_g: 0, sodium_mg: 0 } },
    ]
    for (const over of cases) {
      const r = (await miss(over))!
      expect(r.totals.kcal).toBeGreaterThanOrEqual(0)
      expect(r.totals.kcal).toBeLessThanOrEqual(3000)
      const snap = r.items[0]!.row.nutrientSnapshot
      for (const v of [snap.protein_g, snap.fat_g, snap.carbs_g, snap.fiber_g ?? 0, snap.sodium_mg ?? 0]) expect(v).toBeGreaterThanOrEqual(0)
      expect(snap.kcal).toBeLessThanOrEqual(920)
    }
  })

  it('a miss with a non-finite fallback macro (JSON 1e999) logs finite numbers', async () => {
    const raw: any = JSON.parse(JSON.stringify(payload([item({ name: 'Zorblax stew', canonical_food_key: 'zorblaxqq' })])))
    raw.items[0].fallback_macros_at_estimate = JSON.parse(
      '{"calories_kcal": 1e999, "protein_g": 20, "carbs_g": 1e999, "fat_g": 5, "fiber_g": 1e999, "sodium_mg": 100}',
    )
    const r = (await runPipeline(raw, deps(), foodDb))!
    const snap = r.items[0]!.row.nutrientSnapshot
    for (const v of [snap.kcal, snap.protein_g, snap.fat_g, snap.carbs_g, r.totals.kcal, r.totals.protein_g]) expect(Number.isFinite(v)).toBe(true)
    expect(snap.carbs_g).toBe(0)
    expect(snap.fiber_g).toBeNull()
    expect(snap.protein_g).toBeGreaterThan(0)
  })

  it('a dish whose oil question is asked adds no oil row and claims no uncounted amount', async () => {
    const r = (await runPipeline(
      payload([item({ name: 'Chicken stir fry', canonical_food_key: 'chicken stir fry', cooking_method_cues: [] })]),
      deps(), foodDb,
    ))!
    const q = r.questions.find((x) => x.question.id === 'cooking_oil' && x.rowId === 'item-0')!
    expect(r.meal.ingredients.map((row) => row.id)).toEqual(['item-0'])
    expect(q.disclosure).not.toMatch(/tbsp|tsp|\d/)
    expect(q.disclosure).toMatch(/included in the estimate/)
  })
})

describe('refusal', () => {
  it('returns a refusal without inventing items or calories', async () => {
    const r = await runPipeline(
      {
        schema_version: SCHEMA_VERSION, is_food: false,
        refusal_reason: 'This photo shows a dog, not food.',
        items: [], meal_overall: { identification_confidence: 0, portion_confidence: 0, assumptions: [], clarifying_questions: [] },
      },
      deps(), foodDb,
    )
    expect(r!.isFood).toBe(false)
    expect(r!.refusalReason).toMatch(/dog/)
    expect(r!.items).toHaveLength(0)
    expect(r!.totals.kcal).toBe(0)
  })

  it('rejects a structurally invalid payload rather than half-parsing it', async () => {
    expect(validatePayload({ nonsense: true })).toBeNull()
    expect(await runPipeline({ nonsense: true }, deps(), foodDb)).toBeNull()
  })

  // No provider enforces bounds, patterns or lengths (every wire dialect strips them),
  // so a model can break them freely. One such slip must not discard a paid scan.
  it('repairs value slips instead of discarding the scan', () => {
    const raw: any = JSON.parse(JSON.stringify(payload([item()])))
    raw.schema_version = '1.0'
    raw.meal_overall.portion_confidence = 60
    const it0 = raw.items[0]
    it0.qualitative_size = 'Count: 1'
    it0.identification_confidence = 85
    it0.portion_confidence = 1.2
    it0.clarifying_questions = ['a', 'b', 'c']
    it0.visible_reference_objects = [
      { type: 'hand', bbox: [0.1, 0.1, 0.3, 0.3], confidence: 90 },
      { type: 'none', bbox: [], confidence: 0 },
    ]
    it0.container = { type: 'mug', fill_fraction: 80 }

    const fixed = validatePayload(raw)!
    expect(fixed).not.toBeNull()
    const i = fixed.items[0]!
    expect(i.qualitative_size).toBe('count:1')
    expect(i.identification_confidence).toBe(0.85)
    expect(i.portion_confidence).toBe(1)
    expect(i.clarifying_questions).toEqual(['a', 'b'])
    expect(i.visible_reference_objects).toEqual([{ type: 'hand', bbox: [0.1, 0.1, 0.3, 0.3], confidence: 0.9 }])
    expect(i.container).toEqual({ type: 'mug', fill_fraction: 0.8 })
    expect(fixed.meal_overall.portion_confidence).toBe(0.6)

    const odd: any = JSON.parse(JSON.stringify(payload([item()])))
    odd.items[0].qualitative_size = 'half eaten'
    expect(validatePayload(odd)!.items[0]!.qualitative_size).toBe('medium')
  })

  it('normalises the pack unit case and drops a non-positive pack amount with its unit', () => {
    for (const [unit, want] of [['ML', 'ml'], ['mL', 'ml'], ['G', 'g']] as const) {
      const raw: any = JSON.parse(JSON.stringify(payload([item({ pack_net_amount: 200 })])))
      raw.items[0].pack_net_unit = unit
      expect(validatePayload(raw)!.items[0]!).toMatchObject({ pack_net_amount: 200, pack_net_unit: want })
    }
    for (const amount of [0, -1]) {
      const raw: any = JSON.parse(JSON.stringify(payload([item({ pack_net_amount: amount, pack_net_unit: 'ml' })])))
      expect(validatePayload(raw)!.items[0]!).toMatchObject({ pack_net_amount: null, pack_net_unit: null })
    }
  })

  it('still rejects an unknown enum value, and says where', () => {
    const raw: any = JSON.parse(JSON.stringify(payload([item()])))
    raw.items[0].food_form = 'cylinder'
    expect(validatePayload(raw)).toBeNull()
    expect(payloadIssues(raw)).toEqual(['items.0.food_form'])
    expect(payloadIssues(payload([item()]))).toEqual([])
  })
})

describe('the repair loop is free, local and instant', () => {
  it('recomputes totals after a gram edit with no database or network access', async () => {
    const r = await runPipeline(payload([item()]), deps(), foodDb)
    const meal = r!.meal
    const before = r!.totals.kcal

    // The user halves the portion. No await, no db, no fetch.
    const edited = {
      ...meal,
      ingredients: meal.ingredients.map((row) => ({ ...row, grams: row.grams / 2 })),
    }
    const after = recomputeAfterEdit(edited, r!.items)
    expect(after.totals.kcal).toBeLessThan(before)
    expect(after.totals.kcal).toBeCloseTo(before / 2, -1)
  })

  it('applies portionEatenFraction as a final multiplier', async () => {
    const r = await runPipeline(payload([item()]), deps(), foodDb)
    const half = recomputeAfterEdit({ ...r!.meal, portionEatenFraction: 0.5 }, r!.items)
    expect(half.totals.kcal).toBeCloseTo(r!.totals.kcal / 2, -1)
  })

  it('keeps totals equal to the sum of the visible rows after any edit', async () => {
    const r = await runPipeline(payload([item(), item({ name: 'Rice', canonical_food_key: 'rice, white, cooked' })]), deps(), foodDb)
    const meal = { ...r!.meal, ingredients: r!.meal.ingredients.filter((_, i) => i !== 0) }
    const totals = recomputeTotals(meal)
    const summed = meal.ingredients.reduce((s, row) => s + (row.nutrientSnapshot.kcal * row.grams) / 100, 0)
    expect(totals.kcal).toBeCloseTo(summed, 6)
  })
})

describe('bands and questions are tied to rows by id', () => {
  const fried = () => item({ cooking_method_cues: ['deep_fried_color'], food_form: 'piled' })
  const rice = () => item({ name: 'White rice', canonical_food_key: 'rice, white, cooked', food_form: 'piled', model_gram_estimate: 180 })

  it('removing the first row leaves every other row on the band it was scanned with', async () => {
    const r = await runPipeline(payload([item(), fried(), rice()]), deps(), foodDb)
    const kept = r!.meal.ingredients.filter((row) => row.id !== 'item-0')
    const after = recomputeAfterEdit({ ...r!.meal, ingredients: kept }, r!.items)
    expect(Object.keys(after.bands)).toEqual(kept.map((row) => row.id))
    for (const i of r!.items.filter((x) => x.row.id !== 'item-0')) expect(after.bands[i.row.id]).toEqual(i.band)
  })

  it('links each question to its item row, not to whatever sits at that index', async () => {
    const oily = { ...rice(), uncertainty_reason: 'oil_or_fat_not_visually_determinable' as const }
    const r = await runPipeline(payload([fried(), oily]), deps(), foodDb)
    // The oil filler sits between the two items, so positions and items differ.
    expect(r!.meal.ingredients.map((row) => row.id)).toContain('item-0-oil')
    const rowBound = r!.questions.filter((q) => q.question.id !== 'portion_eaten')
    expect(rowBound.find((q) => q.question.id === 'cooking_oil')?.rowId).toBe('item-1')
    for (const q of rowBound) expect(['item-0', 'item-1']).toContain(q.rowId)
    // "How much of it" is one question for the meal, tied to no row.
    expect(r!.questions.filter((q) => q.question.id === 'portion_eaten').map((q) => q.rowId)).toEqual([undefined])
  })
})

describe('multi-item meals', () => {
  it('resolves each item independently and compounds the band', async () => {
    const r = await runPipeline(
      payload([
        item(),
        item({ name: 'White rice', canonical_food_key: 'rice, white, cooked', food_form: 'piled', model_gram_estimate: 180 }),
      ]),
      deps(), foodDb,
    )
    expect(r!.items).toHaveLength(2)
    expect(r!.items[0]!.row.sourceFoodId).not.toBe(r!.items[1]!.row.sourceFoodId)
    expect(r!.mealBand.halfPct).toBeGreaterThan(0)
  })

  it('never highlights more than one question across the whole meal', async () => {
    const messy = item({
      canonical_food_key: 'chicken stir fry with sauce',
      uncertainty_reason: 'oil_or_fat_not_visually_determinable',
      portion_confidence: 0.2,
    })
    const r = await runPipeline(payload([messy, messy, messy]), deps(), foodDb)
    expect(r!.questions.filter((q) => q.state === 'highlighted').length).toBeLessThanOrEqual(1)
  })
})

describe('a stated weight', () => {
  it('removes the whole portion share of the band, like a weight the user typed', async () => {
    const r = (await runPipeline(payload([item({ stated_amount: { value: 200, unit: 'g' } })]), deps(), foodDb))!
    const s = r.items[0]!
    expect(s.row.grams).toBe(200)
    expect(s.row.gramPathway).toBe('user_edited')
    // With no photo, the estimate a statement stands in for is the model's guess: all of that share goes.
    const typed = computeBand({ ...s.bandInput!, estimatedPathway: 'model_guess', row: s.row })
    expect(s.band.halfPct).toBeCloseTo(typed.halfPct, 6)
    expect(s.band.halfPct).toBeLessThan(0.1) // not the category width (0.25 for a cooked food)
    // And it stays narrow after an edit that recomputes from bandInput.
    expect(recomputeAfterEdit(r.meal, r.items).bands[s.row.id]!.halfPct).toBeCloseTo(typed.halfPct, 6)
  })
})

describe('a printed pack amount', () => {
  it('a printed ml amount tags the row amount_ml with its density and asks no gram question', async () => {
    const r = (await runPipeline(
      payload([item({
        name: 'Orange juice', canonical_food_key: 'orange juice', food_form: 'liquid', is_beverage: true,
        model_gram_estimate: 700, pack_net_amount: 200, pack_net_unit: 'ml',
      })]),
      deps(), foodDb,
    ))!
    const s = r.items[0]!
    expect(s.row.grams).toBeCloseTo(208)
    expect(s.row.gramPathway).toBe('packaged_exact')
    expect(s.row.assumptions).toContainEqual({ type: AMOUNT_ML, gPerMl: 1.04, userConfirmed: true })
    expect(r.questions.some((q) => q.question.id === 'gram_disagreement')).toBe(false)
  })

  it('a corpus miss is priced at the model estimate, so the pack amount scales its calories', async () => {
    const r = (await runPipeline(
      payload([item({
        name: 'Zzyzx bar', canonical_food_key: 'zzyzx qqqq', model_gram_estimate: 250, pack_net_amount: 500, pack_net_unit: 'g',
        fallback_macros_at_estimate: { calories_kcal: 110, protein_g: 5, carbs_g: 10, fat_g: 4, fiber_g: 0, sodium_mg: 0 },
      })]),
      deps(), foodDb,
    ))!
    const row = r.items[0]!.row
    expect(row.isEstimate).toBe(true)
    expect(row.grams).toBe(500)
    expect((row.nutrientSnapshot.kcal * row.grams) / 100).toBeCloseTo(220)
  })
})
