import { describe, expect, it } from 'vitest'
import type { IngredientRow, Item } from '@nutai/core-schema'
import {
  bandFromRow,
  bandTier,
  classifyCategory,
  computeBand,
  COOKING_FAT,
  HIDDEN_ENERGY_SKEW,
  MAX_DISPLAYED_HALF_PCT,
  PROVISIONAL_MATCH,
  mealBand,
  rangeFor,
  SEEDED_BASELINES,
  TIER_GLYPH,
  type Band,
} from './index.js'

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

function row(over: Partial<IngredientRow> = {}): IngredientRow {
  return {
    id: 'r1',
    displayName: 'Chicken breast',
    sourceFoodId: '171077',
    grams: 170,
    nutrientSnapshot: { kcal: 165, protein_g: 31, fat_g: 3.6, carbs_g: 0 },
    origin: 'vision_model',
    gramPathway: 'model_guess',
    bandHalfPct: 0.375,
    isEstimate: false,
    assumptions: [],
    ...over,
  }
}

const base = { baselines: SEEDED_BASELINES, path: 'cloud' as const }

describe('the model self-report is a modifier, never the signal', () => {
  it('does not let high model confidence override a weak pathway', () => {
    const b = computeBand({ ...base, row: row({ gramPathway: 'model_guess' }), item: item({ portion_confidence: 0.99 }) })
    // 0.375 * 0.85 = 0.319. Still clearly a wide band despite the model's 0.99.
    expect(b.halfPct).toBeGreaterThan(0.25)
  })

  it('widens when the model admits it is unsure, and says so in words', () => {
    const sure = computeBand({ ...base, row: row(), item: item({ portion_confidence: 0.9 }) })
    const unsure = computeBand({ ...base, row: row(), item: item({ portion_confidence: 0.2 }) })
    expect(unsure.halfPct).toBeGreaterThan(sure.halfPct)
    expect(unsure.reasons.join(' ')).toMatch(/unsure/)
  })

  it('gives a labeled packaged item a genuinely tight band', () => {
    const b = computeBand({
      ...base,
      row: row({ gramPathway: 'packaged_exact' }),
      item: item({ legible_label_text: 'Serving size 45g', portion_confidence: 0.95 }),
    })
    expect(b.halfPct).toBeLessThan(0.05)
    expect(b.tier).toBe('none')
  })
})

describe('structural widening', () => {
  it('widens a mixed composite dish above its pathway baseline', () => {
    const simple = computeBand({ ...base, row: row(), item: item() })
    const mixed = computeBand({
      ...base, row: row(), item: item({ canonical_food_key: 'chicken stir fry with vegetables' }),
    })
    expect(mixed.halfPct).toBeGreaterThan(simple.halfPct)
    expect(mixed.reasons.join(' ')).toMatch(/Mixed dishes/)
  })

  it('widens ground meat for the 62-77% yield spread', () => {
    const plain = computeBand({ ...base, row: row(), item: item() })
    const ground = computeBand({
      ...base, row: row(), item: item({ canonical_food_key: 'ground beef, pan fried' }),
    })
    expect(ground.halfPct).toBeGreaterThan(plain.halfPct)
    expect(ground.reasons.join(' ')).toMatch(/62-77%/)
  })

  it('widens a poured drink for unknown ABV', () => {
    const b = computeBand({
      ...base, row: row(),
      item: item({ is_beverage: true, beverage_category: 'alcoholic_poured_or_mixed', canonical_food_key: 'beer' }),
    })
    expect(b.reasons.join(' ')).toMatch(/alcohol content/)
  })

  it('widens fried food for oil absorption', () => {
    const b = computeBand({
      ...base, row: row(), item: item({ cooking_method_cues: ['deep_fried_color'] }),
    })
    expect(b.reasons.join(' ')).toMatch(/absorbs/)
  })

  it('widens on the local path, because a closed vocabulary is a real constraint', () => {
    const cloud = computeBand({ ...base, row: row(), item: item() })
    const local = computeBand({ ...base, path: 'local', row: row(), item: item() })
    expect(local.halfPct).toBeGreaterThan(cloud.halfPct)
  })
})

describe('narrowing is earned, not assumed', () => {
  it('narrows only for a consistent personal prior with enough samples', () => {
    const noPrior = computeBand({ ...base, row: row(), item: item() })
    const consistent = computeBand({
      ...base, row: row(), item: item(), priorSampleCount: 8, priorRatioVariance: 0.01,
    })
    const noisy = computeBand({
      ...base, row: row(), item: item(), priorSampleCount: 8, priorRatioVariance: 0.3,
    })
    const tooFew = computeBand({
      ...base, row: row(), item: item(), priorSampleCount: 3, priorRatioVariance: 0.01,
    })
    expect(consistent.halfPct).toBeLessThan(noPrior.halfPct)
    expect(noisy.halfPct).toBe(noPrior.halfPct)
    expect(tooFew.halfPct).toBe(noPrior.halfPct)
  })

  it('narrows when a second opinion agrees and widens when it disagrees', () => {
    const agree = computeBand({
      ...base, row: row({ grams: 170 }), item: item(),
      secondOpinion: { gramsFor: () => 175 },
    })
    const disagree = computeBand({
      ...base, row: row({ grams: 170 }), item: item(),
      secondOpinion: { gramsFor: () => 300 },
    })
    expect(agree.halfPct).toBeLessThan(disagree.halfPct)
    expect(agree.reasons.join(' ')).toMatch(/agreed/)
    expect(disagree.reasons.join(' ')).toMatch(/disagreed/)
  })
})

describe('clamp flags floor the band and never narrow it', () => {
  it('floors at 50% even when everything else says the estimate is tight', () => {
    const b = computeBand({
      ...base,
      row: row({ gramPathway: 'packaged_exact' }),
      item: item({ portion_confidence: 0.99, legible_label_text: 'x' }),
      hadClampFlag: true,
    })
    expect(b.halfPct).toBeGreaterThanOrEqual(0.5)
    expect(b.reasons.join(' ')).toMatch(/please check it/)
  })

  it('never displays a band wider than the cap', () => {
    const b = computeBand({
      ...base, path: 'local',
      row: row({ gramPathway: 'clamped' }),
      item: item({
        canonical_food_key: 'ground beef stir fry',
        portion_confidence: 0.05,
        cooking_method_cues: ['deep_fried_color'],
        is_beverage: true,
        beverage_category: 'blended_shake_or_smoothie',
      }),
      hadClampFlag: true,
    })
    expect(b.halfPct).toBeLessThanOrEqual(MAX_DISPLAYED_HALF_PCT)
  })
})

describe('meal bands compound rather than average', () => {
  const tight: Band = { halfPct: 0.05, tier: 'none', reasons: [] }
  const wide: Band = { halfPct: 0.5, tier: 'very_wide', reasons: ['uncertain'] }

  it('is not the arithmetic mean of its items', () => {
    const b = mealBand([{ kcal: 500, band: tight }, { kcal: 500, band: wide }])
    const mean = (0.05 + 0.5) / 2
    expect(b.halfPct).not.toBeCloseTo(mean, 3)
  })

  it('is never more certain than its dominant contributor', () => {
    // One 900 kcal uncertain main plus three tiny confident sides.
    const b = mealBand([
      { kcal: 900, band: wide },
      { kcal: 20, band: tight },
      { kcal: 20, band: tight },
      { kcal: 20, band: tight },
    ])
    expect(b.halfPct).toBeGreaterThanOrEqual(wide.halfPct * 0.7)
  })

  it('lets a small uncertain side stay small against a labeled main', () => {
    const b = mealBand([{ kcal: 900, band: tight }, { kcal: 30, band: wide }])
    expect(b.halfPct).toBeLessThan(0.2)
  })

  it('handles an empty or zero-calorie meal without NaN', () => {
    expect(mealBand([]).halfPct).toBe(0)
    expect(mealBand([{ kcal: 0, band: tight }]).halfPct).toBe(0)
  })

  it('merges and deduplicates item reasons', () => {
    const b = mealBand([
      { kcal: 100, band: { halfPct: 0.3, tier: 'moderate', reasons: ['a', 'b'] } },
      { kcal: 100, band: { halfPct: 0.3, tier: 'moderate', reasons: ['b', 'c'] } },
    ])
    expect(b.reasons.sort()).toEqual(['a', 'b', 'c'])
  })
})

describe('presentation', () => {
  it('maps half-widths onto ordered tiers', () => {
    expect(bandTier(0.02)).toBe('none')
    expect(bandTier(0.12)).toBe('tight')
    expect(bandTier(0.25)).toBe('moderate')
    expect(bandTier(0.4)).toBe('wide')
    expect(bandTier(0.55)).toBe('very_wide')
  })

  it('has a glyph for every tier, so confidence is legible without colour', () => {
    for (const t of ['none', 'tight', 'moderate', 'wide', 'very_wide'] as const) {
      expect(TIER_GLYPH[t]).toBeTruthy()
    }
  })

  it('computes the displayed range from the band', () => {
    const r = rangeFor(500, { halfPct: 0.2, tier: 'moderate', reasons: [] })
    expect(r.low).toBeCloseTo(400, 6)
    expect(r.high).toBeCloseTo(600, 6)
  })
})

describe('category classification', () => {
  it('routes a label to packaged, a drink to liquid, a stir fry to composite', () => {
    expect(classifyCategory(item({ legible_label_text: 'x' }))).toBe('packaged_labeled')
    expect(classifyCategory(item({ is_beverage: true }))).toBe('liquid')
    expect(classifyCategory(item({ canonical_food_key: 'chicken stir fry' }))).toBe('mixed_composite')
    expect(classifyCategory(item({ cooking_method_cues: ['batter_or_breading'] }))).toBe('hidden_fat_likely')
    expect(classifyCategory(item({ canonical_food_key: 'banana, raw', cooking_method_cues: ['none_visible'] }))).toBe('whole_food')
  })
})

describe('baselines ship honestly labeled', () => {
  it('declares itself seeded until the harness has run', () => {
    expect(SEEDED_BASELINES.provenance['all']).toBe('seeded')
    expect(SEEDED_BASELINES.generatedAt).toBeNull()
  })
})

describe('bands that act: the band narrows when the user confirms something', () => {
  const stirFry = item({ canonical_food_key: 'chicken stir fry with vegetables' })
  // What the store does on a typed weight or a tapped portion chip.
  const weighed = (over: Partial<IngredientRow> = {}) => row({ gramPathway: 'user_edited', ...over })
  const scanned = { ...base, estimatedPathway: 'model_guess' as const }

  it('a confirmed weight removes the portion share: a plain food is left with no band', () => {
    const before = computeBand({ ...scanned, row: row(), item: item() })
    const after = computeBand({ ...scanned, row: weighed(), item: item() })
    expect(before.tier).not.toBe('none')
    expect(after.halfPct).toBe(0)
    expect(after.tier).toBe('none')
  })

  it('a confirmed weight narrows a mixed dish but leaves what a scale cannot tell you', () => {
    const before = computeBand({ ...scanned, row: row(), item: stirFry })
    const after = computeBand({ ...scanned, row: weighed(), item: stirFry })
    expect(after.halfPct).toBeLessThan(before.halfPct)
    expect(after.halfPct).toBeGreaterThan(0.15)
    expect(after.reasons.join(' ')).toMatch(/you set the weight/)
    expect(after.reasons.join(' ')).toMatch(/Mixed dishes/)
  })

  it('never widens on confirmation, whatever the model said about the portion', () => {
    for (const portion_confidence of [0.2, 0.6, 0.95]) {
      for (const it of [item({ portion_confidence }), { ...stirFry, portion_confidence }]) {
        const before = computeBand({ ...scanned, row: row(), item: it })
        const after = computeBand({ ...scanned, row: weighed(), item: it })
        expect(after.halfPct).toBeLessThanOrEqual(before.halfPct)
        expect(after.reasons.join(' ')).not.toMatch(/unsure about this portion/)
      }
    }
  })

  it('a clamp flag still floors the band after the weight is confirmed', () => {
    const b = computeBand({ ...scanned, row: weighed(), item: item(), hadClampFlag: true })
    expect(b.halfPct).toBeGreaterThanOrEqual(0.5)
  })

  it('an unmatched food is wider than a matched one, and narrows when a food is chosen', () => {
    const miss = computeBand({ ...base, row: row({ isEstimate: true, sourceFoodId: null }), item: item() })
    const chosen = computeBand({ ...base, row: row({ isEstimate: false }), item: item() })
    expect(miss.halfPct).toBeGreaterThan(chosen.halfPct)
    expect(miss.reasons.join(' ')).toMatch(/No database match/)
  })

  it('a provisional match carries the spread between its candidates until the user picks', () => {
    const tag = (userConfirmed: boolean) => row({ assumptions: [{ type: PROVISIONAL_MATCH, userConfirmed }] })
    const provisional = computeBand({ ...base, matchSpreadPct: 0.3, row: tag(false), item: item() })
    const picked = computeBand({ ...base, matchSpreadPct: 0.3, row: tag(true), item: item() })
    expect(provisional.halfPct).toBeCloseTo(Math.hypot(picked.halfPct, 0.3), 6)
    expect(picked.reasons.join(' ')).not.toMatch(/More than one database food/)
  })

  it('answering the oil question removes the hidden-fat share and the lean', () => {
    const fried = item({ cooking_method_cues: ['deep_fried_color'] })
    const before = computeBand({ ...base, row: row(), item: fried })
    const after = computeBand({
      ...base, row: row({ assumptions: [{ type: COOKING_FAT, userConfirmed: true }] }), item: fried,
    })
    expect(before.skewUp).toBe(HIDDEN_ENERGY_SKEW)
    expect(after.skewUp).toBeUndefined()
    expect(after.halfPct).toBeLessThan(before.halfPct)
    expect(after.reasons.join(' ')).not.toMatch(/absorbs|oil is not visible/)
  })
})

describe('the range leans up where energy hides', () => {
  const leans = (over: Partial<Item>) => computeBand({ ...base, row: row(), item: item(over) }).skewUp

  it('fried, sauced, mixed and poured items lean up; a plain grilled breast does not', () => {
    expect(leans({ cooking_method_cues: ['deep_fried_color'] })).toBe(HIDDEN_ENERGY_SKEW)
    expect(leans({ cooking_method_cues: ['sauce_coating'] })).toBe(HIDDEN_ENERGY_SKEW)
    expect(leans({ canonical_food_key: 'beef curry' })).toBe(HIDDEN_ENERGY_SKEW)
    expect(leans({ is_beverage: true, beverage_category: 'alcoholic_poured_or_mixed' })).toBe(HIDDEN_ENERGY_SKEW)
    expect(leans({})).toBeUndefined()
  })

  it('extends only the upper side of the range, and never moves the estimate', () => {
    const sym = rangeFor(600, { halfPct: 0.3, tier: 'moderate', reasons: [] })
    const up = rangeFor(600, { halfPct: 0.3, tier: 'moderate', reasons: [], skewUp: HIDDEN_ENERGY_SKEW })
    expect(up.low).toBe(sym.low)
    expect(up.high).toBeCloseTo(600 * 1.4, 6)
    expect(up.high - 600).toBeGreaterThan(600 - up.low)
  })

  it('a meal leans up in proportion to the calories that do', () => {
    const plain: Band = { halfPct: 0.3, tier: 'moderate', reasons: [] }
    const fried: Band = { ...plain, skewUp: HIDDEN_ENERGY_SKEW }
    expect(mealBand([{ kcal: 300, band: plain }, { kcal: 300, band: fried }]).skewUp).toBeCloseTo(HIDDEN_ENERGY_SKEW / 2, 6)
    expect(mealBand([{ kcal: 300, band: plain }]).skewUp).toBeUndefined()
  })
})

describe('exact rows show no band', () => {
  it('a barcode or printed-label row is tier none; published facts keep a tight one', () => {
    expect(bandFromRow(row({ origin: 'barcode', gramPathway: 'packaged_exact', bandHalfPct: 0.05 })).tier).toBe('none')
    expect(bandFromRow(row({ origin: 'label_ocr', gramPathway: 'packaged_exact', bandHalfPct: 0.05 })).tier).toBe('none')
    const web = bandFromRow(row({ origin: 'web_lookup', bandHalfPct: 0.1 }))
    expect(web.tier).toBe('tight')
    expect(web.reasons).toEqual(['Transcribed from published nutrition facts'])
  })
})
