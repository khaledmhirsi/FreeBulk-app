import { describe, expect, it } from 'vitest'
import type { Item } from '@nutai/core-schema'
import {
  canonicalConceptKey,
  clampGrams,
  computeGramBand,
  DEFAULT_MIXED_DISH_DENSITY,
  DISAGREEMENT_THRESHOLD,
  estimateGrams,
  gramsFromPackAmount,
  gramsFromStatedAmount,
  lookupDensity,
  lookupYield,
  MIN_SAMPLES_TO_TRUST,
  oilAbsorptionFor,
  parseCount,
  piledVolume,
  reconcile,
  scaleFromReferences,
  updatePrior,
} from './index.js'
import { GRAM_BOUNDS } from './reconcile.js'
import type { FoodDb, PersonalPrior, PersonalPriors } from './types.js'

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
    portion_confidence: 0.5,
    uncertainty_reason: 'none',
    visible_reference_objects: [],
    container: null,
    cooking_method_cues: [],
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

const emptyPriors: PersonalPriors = { get: () => null, containers: new Map() }

function priorsWith(prior: PersonalPrior): PersonalPriors {
  return { get: () => prior, containers: new Map() }
}

const db = (grams: Record<string, number> = {}): FoodDb => ({
  fnddsPortionGrams: (_id, measure) => grams[measure] ?? null,
})

describe('the ladder is ordered by trust, not convenience', () => {
  it('tier 0 packaged arithmetic wins outright and needs no estimation', () => {
    const r = estimateGrams({
      item: item({ legible_label_text: 'Serving size 45g' }),
      priors: emptyPriors,
      db: db({ medium: 999 }),
      resolved: { foodId: 'x', description: 'Granola', servingSizeG: 45 },
      servingsConsumed: 2,
    })
    expect(r.grams).toBe(90)
    expect(r.pathway).toBe('packaged_exact')
    expect(r.halfPct).toBeCloseTo(0.02, 3)
  })

  it('tier 1 discrete count is checked before any geometry', () => {
    const r = estimateGrams({
      item: item({ food_form: 'discrete', qualitative_size: 'count:3', canonical_food_key: 'egg, boiled' }),
      priors: emptyPriors,
      db: db({ per_unit: 50 }),
      resolved: { foodId: 'egg', description: 'Egg' },
    })
    expect(r.grams).toBe(150)
    expect(r.pathway).toBe('discrete_count')
  })

  it('a count whose total passes the item bound falls through instead of logging it', () => {
    const r = estimateGrams({
      item: item({ food_form: 'discrete', qualitative_size: 'count:100000', canonical_food_key: 'egg, boiled' }),
      priors: emptyPriors,
      db: db({ per_unit: 50 }),
      resolved: { foodId: 'egg', description: 'Egg' },
    })
    expect(r.pathway).not.toBe('discrete_count')
    expect(r.grams).toBeLessThanOrEqual(GRAM_BOUNDS[1])
  })

  it('a size word never replaces grams the model gave: the standard portion is for when it gave none', () => {
    const resolved = { foodId: 'chicken', description: 'Chicken breast' }
    const sized = (model_gram_estimate: number | null, qualitative_size: string) =>
      estimateGrams({ item: item({ model_gram_estimate, qualitative_size }), priors: emptyPriors, db: db({ medium: 85 }), resolved })
    // 200 g on the plate, called "medium": 200 g, as it would be had the model said "large".
    expect(sized(200, 'medium')).toMatchObject({ grams: 200, pathway: 'model_guess' })
    expect(sized(200, 'large')).toMatchObject({ grams: 200, pathway: 'model_guess' })
    // Close to the standard portion: still the model's grams, never a blend.
    expect(sized(100, 'medium').grams).toBe(100)
    expect(sized(null, 'medium')).toMatchObject({ grams: 85, pathway: 'fndds_standard_portion' })
  })

  it('falls to the model guess only when nothing better exists', () => {
    const r = estimateGrams({
      item: item(),
      priors: emptyPriors,
      db: db(),
      resolved: null,
    })
    expect(r.pathway).toBe('model_guess')
    expect(r.grams).toBe(170)
  })

  it('a trusted personal prior outranks the model guess', () => {
    const prior: PersonalPrior = {
      foodConceptKey: 'chicken breast',
      ewmaRatio: 0.9,
      ratioVariance: 0.01,
      sampleCount: 5,
      medianGrams: 153,
      lastCorrectedAt: 0,
    }
    const r = estimateGrams({
      item: item(),
      priors: priorsWith(prior),
      db: db(),
      resolved: null,
    })
    expect(r.pathway).toBe('personal_prior')
    expect(r.grams).toBeCloseTo(153, 6)
    expect(r.personalPriorApplied?.sampleCount).toBe(5)
  })

  it('an untrusted prior below the sample threshold does not outrank anything', () => {
    const prior: PersonalPrior = {
      foodConceptKey: 'chicken breast',
      ewmaRatio: 0.5,
      ratioVariance: 0,
      sampleCount: MIN_SAMPLES_TO_TRUST - 1,
      medianGrams: 85,
      lastCorrectedAt: 0,
    }
    const r = estimateGrams({ item: item(), priors: priorsWith(prior), db: db(), resolved: null })
    expect(r.pathway).toBe('model_guess')
  })
})

describe('reconciliation refuses to average away disagreement', () => {
  it('surfaces a question instead of blending when signals diverge', () => {
    const out = reconcile([
      { grams: 220, pathway: 'fndds_standard_portion', weight: 0.55, spread: 0.25 },
      { grams: 140, pathway: 'model_guess', weight: 0.25, spread: 0.4 },
    ])
    expect(out.surfaceDisagreementQuestion).toBe(true)
    expect(out.grams).toBe(220)
    expect(out.rivalGrams).toBe(140)
    // The blended value 190 must NOT be what the user is shown.
    expect(out.grams).not.toBeCloseTo(190, 0)
  })

  it('blends the top two when they agree closely', () => {
    const out = reconcile([
      { grams: 200, pathway: 'fndds_standard_portion', weight: 0.6, spread: 0.25 },
      { grams: 190, pathway: 'model_guess', weight: 0.4, spread: 0.4 },
    ])
    expect(out.surfaceDisagreementQuestion).toBeUndefined()
    expect(out.grams).toBeCloseTo((200 * 0.6 + 190 * 0.4) / 1.0, 6)
  })

  it('blends only the top two, never a weak third', () => {
    const out = reconcile([
      { grams: 200, pathway: 'fndds_standard_portion', weight: 0.6, spread: 0.25 },
      { grams: 190, pathway: 'model_guess', weight: 0.4, spread: 0.4 },
      { grams: 20, pathway: 'container_fill', weight: 0.05, spread: 0.5 },
    ])
    expect(out.grams).toBeGreaterThan(150)
  })

  it('honors the documented threshold exactly', () => {
    const justUnder = reconcile([
      { grams: 100, pathway: 'fndds_standard_portion', weight: 0.6, spread: 0.2 },
      { grams: 100 * (1 - DISAGREEMENT_THRESHOLD + 0.01), pathway: 'model_guess', weight: 0.4, spread: 0.4 },
    ])
    expect(justUnder.surfaceDisagreementQuestion).toBeUndefined()

    const justOver = reconcile([
      { grams: 100, pathway: 'fndds_standard_portion', weight: 0.6, spread: 0.2 },
      { grams: 100 * (1 - DISAGREEMENT_THRESHOLD - 0.01), pathway: 'model_guess', weight: 0.4, spread: 0.4 },
    ])
    expect(justOver.surfaceDisagreementQuestion).toBe(true)
  })

  it('falls back honestly with no candidates at all', () => {
    const out = reconcile([])
    expect(out.forceLowConfidence).toBe(true)
    expect(out.spread).toBeGreaterThanOrEqual(0.5)
  })
})

describe('reference objects are ranked by variance, not by how often they appear', () => {
  const bbox = [0.1, 0.1, 0.2, 0.05] as const

  it('prefers a credit card over a dinner plate even when both are present', () => {
    const s = scaleFromReferences(
      [
        { type: 'dinner_plate', bbox: [...bbox], confidence: 0.99 },
        { type: 'credit_card', bbox: [...bbox], confidence: 0.6 },
      ],
      1000,
      1000,
    )
    expect(s?.sourceType).toBe('credit_card')
    expect(s?.tier).toBe('exact')
    expect(s?.relativeSigma).toBe(0)
  })

  it('never derives a scale from a hand, however confident the detection', () => {
    const s = scaleFromReferences([{ type: 'hand', bbox: [...bbox], confidence: 1 }], 1000, 1000)
    expect(s).toBeNull()
  })

  it('gives a bare plate a medium tier that carries its own wide sigma', () => {
    const s = scaleFromReferences([{ type: 'dinner_plate', bbox: [...bbox], confidence: 0.9 }], 1000, 1000)
    expect(s?.tier).toBe('medium')
    // 30mm sigma on a 280mm plate.
    expect(s?.relativeSigma).toBeCloseTo(30 / 280, 6)
  })

  it('ignores a low-confidence detection', () => {
    const s = scaleFromReferences([{ type: 'credit_card', bbox: [...bbox], confidence: 0.2 }], 1000, 1000)
    expect(s).toBeNull()
  })
})

describe('density has no universal constant', () => {
  it('separates leafy greens from casseroles by more than an order of magnitude', () => {
    const salad = lookupDensity('salad greens, raw')
    const lasagna = lookupDensity('lasagna')
    expect(salad.gPerMl).toBeCloseTo(0.06, 3)
    expect(lasagna.gPerMl).toBeCloseTo(1.04, 3)
    expect(lasagna.gPerMl / salad.gPerMl).toBeGreaterThan(15)
  })

  it('falls back through food group before the mixed-dish default', () => {
    expect(lookupDensity('arugula and kale mix').tier).toBe('food_group')
    expect(lookupDensity('something nobody has ever eaten').gPerMl).toBe(DEFAULT_MIXED_DISH_DENSITY)
  })

  it('always resolves to something and records which tier did it', () => {
    for (const key of ['olive oil', 'unknown mystery stew', 'rice, cooked']) {
      const d = lookupDensity(key)
      expect(d.gPerMl).toBeGreaterThan(0)
      expect(['exact', 'food_group', 'default']).toContain(d.tier)
    }
  })
})

describe('cooking yields are food-class-specific — no generic meat constant', () => {
  it('does not apply a chicken-like yield to bacon', () => {
    const bacon = lookupYield('bacon', 'pan_fried')
    const chicken = lookupYield('chicken breast', 'baked')
    expect(bacon?.yield).toBeCloseTo(0.31, 3)
    expect(chicken?.yield).toBeCloseTo(0.72, 3)
    // A generic ~75% constant applied to bacon would be off by more than 2x.
    expect(chicken!.yield / bacon!.yield).toBeGreaterThan(2)
  })

  it('returns null rather than guessing for an unknown class', () => {
    expect(lookupYield('space food', 'baked')).toBeNull()
  })
})

describe('oil absorption moves mass for visibly fried food', () => {
  it('adds a quarter of the mass back for deep-fried potato', () => {
    const oil = oilAbsorptionFor('french fries', ['deep_fried_color'], 200)
    expect(oil?.absorptionClass).toBe('deep_fried_potato')
    expect(oil?.addedOilGrams).toBeCloseTo(50, 6)
  })

  it('applies a much smaller correction for a pan-fry sheen', () => {
    const oil = oilAbsorptionFor('chicken breast', ['visible_oil_sheen'], 200)
    expect(oil?.absorptionClass).toBe('pan_fried_generic')
    expect(oil?.addedOilGrams).toBeCloseTo(12, 6)
  })

  it('does nothing when there is no visual evidence of oil', () => {
    expect(oilAbsorptionFor('chicken breast', ['grill_marks'], 200)).toBeNull()
    expect(oilAbsorptionFor('salad', ['none_visible'], 200)).toBeNull()
  })

  it('reports the oil separately and leaves the food mass alone end to end', () => {
    const plain = estimateGrams({
      item: item({ canonical_food_key: 'french fries', model_gram_estimate: 150, cooking_method_cues: [] }),
      priors: emptyPriors, db: db(), resolved: null,
    })
    const fried = estimateGrams({
      item: item({ canonical_food_key: 'french fries', model_gram_estimate: 150, cooking_method_cues: ['deep_fried_color'] }),
      priors: emptyPriors, db: db(), resolved: null,
    })
    expect(fried.grams).toBe(plain.grams)
    expect(fried.addedOilGrams).toBeCloseTo(37.5, 6)
  })
})

describe('bands', () => {
  it('orders pathways so a better signal is never shown as less certain', () => {
    const packaged = computeGramBand({ pathway: 'packaged_exact' })
    const count = computeGramBand({ pathway: 'discrete_count' })
    const guess = computeGramBand({ pathway: 'model_guess' })
    expect(packaged.halfPct).toBeLessThan(count.halfPct)
    expect(count.halfPct).toBeLessThan(guess.halfPct)
  })

  it('widens for a mixed dish', () => {
    const single = computeGramBand({ pathway: 'model_guess' })
    const mixed = computeGramBand({ pathway: 'model_guess', isMixedDish: true })
    expect(mixed.halfPct).toBeGreaterThan(single.halfPct)
  })

  it('widens for ground meat, whose yield spans 62-77% on invisible factors', () => {
    const plain = computeGramBand({ pathway: 'geometry_soft_ref' })
    const ground = computeGramBand({ pathway: 'geometry_soft_ref', isGroundMeat: true })
    expect(ground.halfPct).toBeGreaterThan(plain.halfPct)
  })

  it('keeps a noisy personal prior wide even at a high sample count', () => {
    const consistent = computeGramBand({ pathway: 'personal_prior', priorSampleCount: 20, priorVariance: 0.0001 })
    const noisy = computeGramBand({ pathway: 'personal_prior', priorSampleCount: 20, priorVariance: 0.09 })
    expect(noisy.halfPct).toBeGreaterThan(consistent.halfPct)
  })

  it('never claims better than 2% and never exceeds 80%', () => {
    const tight = computeGramBand({ pathway: 'packaged_exact' })
    const wild = computeGramBand({
      pathway: 'clamped', measuredSpread: 5, isMixedDish: true, isGroundMeat: true, isUnknownBeverage: true,
    })
    expect(tight.halfPct).toBeGreaterThanOrEqual(0.02)
    expect(wild.halfPct).toBeLessThanOrEqual(0.8)
  })

  it('gives a user-typed number no band at all', () => {
    expect(computeGramBand({ pathway: 'user_edited' }).halfPct).toBeCloseTo(0.02, 6)
  })
})

describe('personal priors are statistics, not fine-tuning', () => {
  it('converges toward a user who consistently serves larger portions', () => {
    let p = updatePrior(null, 'rice', 150, 200, 1)
    for (let i = 0; i < 10; i++) p = updatePrior(p, 'rice', 150, 200, i + 2)
    expect(p.ewmaRatio).toBeCloseTo(200 / 150, 2)
    expect(p.sampleCount).toBe(11)
  })

  it('records variance so inconsistency stays visible', () => {
    let p = updatePrior(null, 'rice', 150, 150, 1)
    p = updatePrior(p, 'rice', 150, 300, 2)
    p = updatePrior(p, 'rice', 150, 75, 3)
    expect(p.ratioVariance).toBeGreaterThan(0)
  })

  it('keys chix breast, grilled chicken breast and chicken breast to one concept', () => {
    const a = canonicalConceptKey('chicken breast')
    const b = canonicalConceptKey('grilled chicken breast')
    const c = canonicalConceptKey('chix breast')
    expect(a).toBe(b)
    expect(b).toBe(c)
  })

  it('prefers a resolved database id over the string path', () => {
    expect(canonicalConceptKey('anything at all', '171077')).toBe('fdc:171077')
  })

  it('survives a zero model estimate without producing NaN', () => {
    const p = updatePrior(null, 'rice', 0, 200, 1)
    expect(Number.isFinite(p.ewmaRatio)).toBe(true)
  })
})

describe('geometry', () => {
  it('models a pile as a spherical cap that grows with footprint', () => {
    const small = piledVolume(50, 'scooped_grain')
    const large = piledVolume(200, 'scooped_grain')
    expect(large.ml).toBeGreaterThan(small.ml)
    // Volume grows faster than area, since height scales with radius too.
    expect(large.ml / small.ml).toBeGreaterThan(4)
  })

  it('gives a loose salad a much lower pile than scooped rice at equal area', () => {
    expect(piledVolume(100, 'leafy_salad').ml).toBeLessThan(piledVolume(100, 'scooped_grain').ml)
  })
})

describe('hard bounds', () => {
  it('flags rather than silently truncating', () => {
    const out = clampGrams({ grams: 99_999, pathway: 'model_guess', spread: 0.4 })
    expect(out.grams).toBe(3000)
    expect(out.pathway).toBe('clamped')
    expect(out.forceLowConfidence).toBe(true)
  })

  it('leaves an in-bounds value completely alone', () => {
    const input = { grams: 150, pathway: 'model_guess' as const, spread: 0.4 }
    expect(clampGrams(input)).toBe(input)
  })
})

describe('parseCount', () => {
  it('reads count:N and rejects everything else', () => {
    expect(parseCount('count:3')).toBe(3)
    expect(parseCount('count:1.5')).toBe(1.5)
    expect(parseCount('medium')).toBeNull()
    expect(parseCount('count:0')).toBeNull()
  })
})

describe('an amount the user stated outranks the whole ladder', () => {
  // Every estimating tier has something to say here, and none of it may count.
  const loaded = db({ per_unit: 50, medium: 140, cup: 158, tbsp: 13.5 })
  const resolved = { foodId: '1', description: 'x' }
  const run = (over: Partial<Item>, d: FoodDb = loaded, r: typeof resolved | null = resolved) =>
    estimateGrams({ item: item(over), priors: emptyPriors, db: d, resolved: r })

  it('takes stated grams as said, over the model guess and the standard portion', () => {
    const g = run({ stated_amount: { value: 200, unit: 'g' }, model_gram_estimate: 120 })
    expect(g.grams).toBe(200)
    expect(g.pathway).toBe('user_edited')
    expect(g.halfPct).toBe(0.02)
    expect(g.surfaceDisagreementQuestion).toBeUndefined()
  })

  it('takes stated grams over a trusted personal prior', () => {
    const prior: PersonalPrior = {
      foodConceptKey: 'k', ewmaRatio: 1.5, ratioVariance: 0.01, sampleCount: 9, medianGrams: 255, lastCorrectedAt: 0,
    }
    const g = estimateGrams({
      item: item({ stated_amount: { value: 200, unit: 'g' } }), priors: priorsWith(prior), db: loaded, resolved,
    })
    expect(g.grams).toBe(200)
    expect(g.personalPriorApplied).toBeUndefined()
  })

  it('does not add frying oil to a weight the user gave', () => {
    const g = run({ stated_amount: { value: 150, unit: 'g' }, cooking_method_cues: ['deep_fried_color'] })
    expect(g.grams).toBe(150)
    expect(g.addedOilGrams).toBeUndefined()
  })

  it('converts a household measure with the matched food’s own portion row', () => {
    const cup = run({ stated_amount: { value: 1, unit: 'cup' }, canonical_food_key: 'rice, white, cooked' })
    expect(cup.grams).toBe(158)
    expect(cup.pathway).toBe('user_edited')
    expect(run({ stated_amount: { value: 2, unit: 'tbsp' } }).grams).toBe(27)
  })

  it('scales another measured row when the stated measure has none', () => {
    // No tsp row: a teaspoon is a third of this food's tablespoon.
    expect(run({ stated_amount: { value: 3, unit: 'tsp' } }, db({ tbsp: 13.5 })).grams).toBeCloseTo(13.5, 1)
    expect(run({ stated_amount: { value: 236.6, unit: 'ml' } }, db({ cup: 158 })).grams).toBeCloseTo(158, 5)
  })

  it('falls back to an exact density when the food has no measured portion', () => {
    const g = run({ stated_amount: { value: 250, unit: 'ml' }, canonical_food_key: 'whole milk' }, db(), null)
    expect(g.grams).toBeCloseTo(257.5, 5)
    expect(g.pathway).toBe('user_edited')
  })

  it('weighs a stated ml with the food\'s exact density over its cup row, and keeps the density to show ml', () => {
    // Whole milk: USDA's cup row (229 g) would make 300 ml 290.4 g; milk is 1.03 g/ml.
    const g = run({ stated_amount: { value: 300, unit: 'ml' }, canonical_food_key: 'milk, whole' }, db({ cup: 229 }))
    expect(g.grams).toBeCloseTo(309, 5)
    expect(g.gPerMl).toBeCloseTo(1.03, 9)
    expect(g.pathway).toBe('user_edited')
    // No exact density: the food's own cup row still weighs it, and the row still shows ml.
    const rice = run({ stated_amount: { value: 236.6, unit: 'ml' } }, db({ cup: 158 }))
    expect(rice.gPerMl).toBeCloseTo(158 / 236.6, 6)
    // A cup is not an ml amount: no density to show it in ml.
    expect(run({ stated_amount: { value: 1, unit: 'cup' }, canonical_food_key: 'milk, whole' }, db({ cup: 229 })).gPerMl).toBeUndefined()
  })

  it('keeps a stated volume an ESTIMATE when only a generic density is known', () => {
    const g = run({ stated_amount: { value: 1, unit: 'cup' }, canonical_food_key: 'zzz unknown dish' }, db(), null)
    expect(g.grams).toBeCloseTo(236.6 * DEFAULT_MIXED_DISH_DENSITY, 5)
    expect(g.pathway).toBe('container_fill')
    expect(g.halfPct).toBeGreaterThanOrEqual(0.3)
  })

  it('multiplies a stated count by the per-unit weight, whatever the food form', () => {
    const g = run({ stated_amount: { value: 2, unit: 'count' }, food_form: 'piled', qualitative_size: 'medium' })
    expect(g.grams).toBe(100)
    expect(g.pathway).toBe('discrete_count')
  })

  it('weighs a stated can, scoop or handful with the food’s own row, and only with it', () => {
    const tuna = db({ can: 107, scoop: 28.7 })
    const can = run({ stated_amount: { value: 2, unit: 'can' }, model_gram_estimate: 150 }, tuna)
    expect(can.grams).toBe(214)
    expect(can.pathway).toBe('discrete_count')
    expect(run({ stated_amount: { value: 1, unit: 'scoop' } }, tuna).grams).toBeCloseTo(28.7, 6)
    // No handful row: nothing is invented, and the ladder is left with what it has.
    expect(gramsFromStatedAmount(item({ stated_amount: { value: 1, unit: 'handful' } }), resolved, tuna)).toBeNull()
    expect(run({ stated_amount: { value: 1, unit: 'handful' }, model_gram_estimate: 25 }, db()).pathway).toBe('model_guess')
  })

  it('lets the ladder handle a stated count that has no per-unit weight', () => {
    expect(gramsFromStatedAmount(item({ stated_amount: { value: 2, unit: 'count' } }), resolved, db())).toBeNull()
    const g = run({ stated_amount: { value: 2, unit: 'count' }, model_gram_estimate: 60 }, db())
    expect(g.grams).toBe(60)
    expect(g.pathway).toBe('model_guess')
  })

  it('leaves an unstated amount ("some rice") to the normal ladder and its normal band', () => {
    for (const stated_amount of [null, undefined, { value: 0, unit: 'g' as const }, { value: -3, unit: 'cup' as const }]) {
      const g = run({ stated_amount, model_gram_estimate: 150 })
      expect(g.pathway).toBe('model_guess')
      expect(g.halfPct).toBeGreaterThanOrEqual(0.375)
    }
  })

  it('flags an absurd stated weight instead of passing it through', () => {
    const g = run({ stated_amount: { value: 50_000, unit: 'g' } })
    expect(g.pathway).toBe('clamped')
    expect(g.grams).toBe(3000)
  })
})

describe('a printed pack amount', () => {
  const run = (over: Partial<Item>, d: FoodDb = db(), resolved: { foodId: string; description: string; servingSizeG?: number } | null = null) =>
    estimateGrams({ item: item(over), priors: emptyPriors, db: d, resolved })

  it('200 ml of orange juice is 208 g, packaged_exact, 1.04 g/ml, and has no rival', () => {
    const r = run({
      canonical_food_key: 'orange juice', food_form: 'liquid', model_gram_estimate: 700,
      container: { type: 'takeout_container', fill_fraction: 1 }, pack_net_amount: 200, pack_net_unit: 'ml',
    })
    expect(r.grams).toBeCloseTo(208)
    expect(r.pathway).toBe('packaged_exact')
    expect(r.gPerMl).toBe(1.04)
    expect(r.surfaceDisagreementQuestion).toBeUndefined()
  })

  it('330 g printed is 330 g', () => {
    const r = run({ pack_net_amount: 330, pack_net_unit: 'g' })
    expect(r.grams).toBe(330)
    expect(r.pathway).toBe('packaged_exact')
    expect(r.gPerMl).toBeUndefined()
  })

  it('a stated amount still outranks the printed amount', () => {
    const r = run({ stated_amount: { value: 100, unit: 'g' }, pack_net_amount: 330, pack_net_unit: 'g' })
    expect(r.grams).toBe(100)
    expect(r.pathway).toBe('user_edited')
  })

  it('the printed amount outranks a legible label plus a database serving', () => {
    const r = run(
      { pack_net_amount: 200, pack_net_unit: 'g', legible_label_text: 'Serving size 40 g' },
      db(), { foodId: '1', description: 'x', servingSizeG: 40 },
    )
    expect(r.grams).toBe(200)
  })

  it('a printed amount outside the gram bounds is dropped and the ladder falls through', () => {
    const r = run({ pack_net_amount: 5000, pack_net_unit: 'g' })
    expect(r.pathway).not.toBe('packaged_exact')
    expect(r.grams).toBe(170)
  })

  it('an unnamed drink in ml is priced at 1.0 g/ml, not the mixed-dish default', () => {
    const r = gramsFromPackAmount(item({ canonical_food_key: 'orange drink', is_beverage: true, pack_net_amount: 200, pack_net_unit: 'ml' }))!
    expect(r.grams).toBe(200)
    expect(r.gPerMl).toBe(1)
    expect(r.spread).toBe(0.05)
    const liquid = gramsFromPackAmount(item({ canonical_food_key: 'laban', food_form: 'liquid', pack_net_amount: 200, pack_net_unit: 'ml' }))!
    expect(liquid.gPerMl).toBe(1)
    // Not a drink and not a liquid: today's default stays.
    expect(gramsFromPackAmount(item({ canonical_food_key: 'zzyzx qqqq', pack_net_amount: 200, pack_net_unit: 'ml' }))!.gPerMl).toBe(0.9)
  })

  it('a zero amount or a missing unit is ignored', () => {
    expect(gramsFromPackAmount(item({ pack_net_amount: 0, pack_net_unit: 'g' }))).toBeNull()
    expect(gramsFromPackAmount(item({ pack_net_amount: 200, pack_net_unit: null }))).toBeNull()
    expect(gramsFromPackAmount(item({ pack_net_amount: 200 }))).toBeNull()
    expect(run({ pack_net_amount: 0, pack_net_unit: 'g' }).pathway).toBe('model_guess')
  })
})
