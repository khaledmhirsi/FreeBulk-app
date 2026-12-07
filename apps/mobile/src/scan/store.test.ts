import { beforeEach, describe, expect, it } from 'vitest'
import { COOKING_FAT, HIDDEN_ENERGY_SKEW, PROVISIONAL_MATCH, SEEDED_BASELINES, mealBand } from '@nutai/confidence'
import type { IngredientRow, Item, LoggedMeal } from '@nutai/core-schema'
import { recomputeAfterEdit } from '@nutai/pipeline'
import type { BandInput, ScanQuestion, ScanResult } from '@nutai/pipeline'
import { QUESTION_BANK } from '@nutai/repair'
import {
  addFood,
  addRow,
  answerQuestion,
  applyCandidate,
  applyWebOption,
  autoApplyWebOption,
  settledLookups,
  editGrams,
  getPhase,
  removeRow,
  reset,
  setPhase,
  setPortionEaten,
  setWebLookup,
  lastLookupOutcome,
  addScanCost,
  applyLabelRow,
  setLabelNote,
  setSaving,
} from './store'

/**
 * The scan store's arithmetic — the numbers the user actually edits.
 *
 * Every mutation must recompute locally and keep the invariant that displayed
 * calories are reproducible from displayed macros. applyWebOption gets the
 * hardest scrutiny: it converts PER-SERVING published values into a per-100g
 * snapshot, and an error there mislabels every branded food in the app.
 */

function row(over: Partial<IngredientRow> = {}): IngredientRow {
  return {
    id: 'r1',
    displayName: 'Grilled chicken breast',
    sourceFoodId: '1',
    grams: 170,
    nutrientSnapshot: { kcal: 165, protein_g: 31, fat_g: 3.6, carbs_g: 0, fiber_g: 0, sugar_g: 0, sodium_mg: 74 },
    origin: 'vision_model',
    gramPathway: 'fndds_standard_portion' as IngredientRow['gramPathway'],
    bandHalfPct: 0.2,
    isEstimate: false,
    assumptions: [],
    ...over,
  }
}

/** What the model saw, for rows that are photo estimates. Keyed by row id. */
function seen(over: Partial<Item> = {}): BandInput {
  return {
    baselines: SEEDED_BASELINES,
    path: 'cloud',
    estimatedPathway: 'model_guess',
    item: {
      name: 'Food',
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
      fallback_macros_at_estimate: { calories_kcal: 280, protein_g: 53, carbs_g: 0, fat_g: 6, fiber_g: 0, sodium_mg: 130 },
      ...over,
    },
  }
}

function readyWith(rows: IngredientRow[], inputs: Record<string, BandInput> = {}): void {
  const edited: LoggedMeal = {
    id: 'm1',
    loggedAt: '2026-08-01T12:00:00Z',
    ingredients: rows,
    portionEatenFraction: 1,
    engineId: 'test',
    promptVersion: null,
    schemaVersion: null,
    clampFlags: [],
  }
  const items: ScanResult['items'] = rows.map((r) => ({
    row: r,
    band: { halfPct: r.bandHalfPct, tier: 'moderate', reasons: [] },
    resolution: 'auto_accept',
    gramPathway: r.gramPathway,
    ...(inputs[r.id] ? { bandInput: inputs[r.id]! } : {}),
  }))
  const { meal, totals, mealBand, bands } = recomputeAfterEdit(edited, items)
  const result: ScanResult = {
    isFood: true,
    refusalReason: null,
    items,
    meal,
    totals,
    mealBand,
    questions: [],
    clampFlags: [],
    zeroHitCount: 0,
  }
  setPhase({ kind: 'ready', photoUri: null, result, bands, meta: null, webLookups: {} })
}

const kcalOf = (r: IngredientRow) => (r.nutrientSnapshot.kcal * r.grams) / 100

const readyPhase = () => {
  const p = getPhase()
  if (p.kind !== 'ready') throw new Error(`expected ready, got ${p.kind}`)
  return p
}

beforeEach(() => reset())

describe('editGrams', () => {
  it('scales totals linearly and instantly', () => {
    readyWith([row()])
    const before = readyPhase().result.totals.kcal
    editGrams('r1', 340)
    const after = readyPhase().result.totals.kcal
    expect(after).toBeGreaterThan(before * 1.8)
    expect(after).toBeLessThan(before * 2.2)
  })

  it('editing the amount of an ml row keeps it an ml row', () => {
    readyWith([row({ grams: 208, assumptions: [{ type: 'amount_ml', gPerMl: 1.04, userConfirmed: true }] })])
    editGrams('r1', 260)
    const r = readyPhase().result.meal.ingredients[0]!
    expect(r.grams).toBe(260)
    expect(r.assumptions).toContainEqual({ type: 'amount_ml', gPerMl: 1.04, userConfirmed: true })
  })

  it('ignores garbage input rather than corrupting the row', () => {
    readyWith([row()])
    const before = readyPhase().result.totals.kcal
    editGrams('r1', Number.NaN)
    editGrams('r1', -50)
    editGrams('r1', 5001)
    expect(readyPhase().result.totals.kcal).toBe(before)
  })

  it('bounds an ml row in ml, the unit its field shows', () => {
    readyWith([row({ grams: 208, assumptions: [{ type: 'amount_ml', gPerMl: 1.04, userConfirmed: true }] })])
    // 4,900 ml of a 1.04 g/ml drink is 5,096 g: within the 5,000 ml the field accepts.
    editGrams('r1', 4900 * 1.04)
    expect(readyPhase().result.meal.ingredients[0]!.grams).toBeCloseTo(5096)
    editGrams('r1', 5001 * 1.04)
    expect(readyPhase().result.meal.ingredients[0]!.grams).toBeCloseTo(5096)
  })
})

describe('removeRow', () => {
  it('drops the row and its contribution', () => {
    readyWith([row(), row({ id: 'r2', displayName: 'Rice', nutrientSnapshot: { kcal: 130, protein_g: 2.7, fat_g: 0.3, carbs_g: 28, fiber_g: 0, sugar_g: 0, sodium_mg: 1 }, grams: 180 })])
    removeRow('r2')
    const p = readyPhase()
    expect(p.result.meal.ingredients).toHaveLength(1)
    expect(p.result.totals.kcal).toBeLessThan(300)
  })
})

describe('setPortionEaten', () => {
  it('applies as a final multiplier and clamps to [0,1]', () => {
    readyWith([row()])
    const full = readyPhase().result.totals.kcal
    setPortionEaten(0.5)
    const half = readyPhase().result.totals.kcal
    expect(half).toBeGreaterThan(full * 0.4)
    expect(half).toBeLessThan(full * 0.6)

    setPortionEaten(7)
    expect(readyPhase().result.meal.portionEatenFraction).toBe(1)
  })
})

describe('autoApplyWebOption — a late lookup never overrides the user', () => {
  const option = { label: 'Cola', serving_g: 330, serving_desc: null, calories_kcal: 139, protein_g: 0, carbs_g: 35, fat_g: 0, fiber_g: null, sodium_mg: null }

  it('auto-apply skips a row the user re-matched', () => {
    readyWith([row({ isEstimate: true, sourceFoodId: null, origin: 'vision_model' })])
    applyCandidate('r1', { foodId: '999', nutrientSnapshot: row().nutrientSnapshot })
    expect(autoApplyWebOption('m1', 'r1', option, null, null)).toBe(false)
    const r = readyPhase().result.meal.ingredients[0]!
    expect(r.sourceFoodId).toBe('999')
    expect(r.origin).toBe('db_search')
  })

  it('a weight the user typed while the lookup ran is kept', () => {
    readyWith([row({ grams: 100, isEstimate: true, sourceFoodId: null, origin: 'vision_model', gramPathway: 'model_guess' as IngredientRow['gramPathway'] })])
    editGrams('r1', 150)
    expect(autoApplyWebOption('m1', 'r1', option, null, null)).toBe(true)
    expect(readyPhase().result.meal.ingredients[0]!.grams).toBe(150)
  })

  it('applies to a row nobody touched, including a branded database match', () => {
    readyWith([row({ sourceFoodId: '1', origin: 'db_search', isEstimate: false })])
    expect(autoApplyWebOption('m1', 'r1', option, null, '1')).toBe(true)
    expect(readyPhase().result.meal.ingredients[0]!.origin).toBe('web_lookup')
  })
})

describe('autoApplyWebOption: an option with no serving weight', () => {
  const sandwich = { label: 'Sandwich', serving_g: null, serving_desc: null, calories_kcal: 550, protein_g: 20, carbs_g: 40, fat_g: 20, fiber_g: null, sodium_mg: null }
  const platter = (grams: number) =>
    row({ grams, isEstimate: true, sourceFoodId: null, gramPathway: 'model_guess', nutrientSnapshot: { kcal: 250, protein_g: 12, fat_g: 10, carbs_g: 25, fiber_g: null, sugar_g: null, sodium_mg: null } })

  it('is left for the user to pick on a platter of three, and the row keeps its estimate', () => {
    readyWith([platter(600)])
    const before = readyPhase().result.meal.ingredients[0]
    expect(autoApplyWebOption('m1', 'r1', sandwich, null, null)).toBe(false)
    expect(readyPhase().result.meal.ingredients[0]).toBe(before)
  })

  it('still applies to a single sandwich', () => {
    readyWith([platter(200)])
    expect(autoApplyWebOption('m1', 'r1', sandwich, null, null)).toBe(true)
    expect(readyPhase().result.meal.ingredients[0]!.origin).toBe('web_lookup')
  })
})

describe('once Log It is tapped', () => {
  const option = { label: 'Cola', serving_g: 330, serving_desc: null, calories_kcal: 139, protein_g: 0, carbs_g: 35, fat_g: 0, fiber_g: null, sodium_mg: null }
  const estimate = () => row({ isEstimate: true, sourceFoodId: null, origin: 'vision_model' })
  const label = { row: row({ origin: 'label_ocr', gramPathway: 'packaged_exact', grams: 360 }), pack: null, amountIsServing: false }

  it('a lookup or a label read that finishes late does not change the meal being saved', () => {
    readyWith([estimate()])
    const tapped = readyPhase().result.meal
    setSaving('m1')
    expect(autoApplyWebOption('m1', 'r1', option, null, null)).toBe(false)
    expect(applyLabelRow('m1', 'r1', label, 'k')).toBe(false)
    expect(readyPhase().result.meal).toBe(tapped)
  })

  it('a save that failed gives the meal back: the lookup applies again', () => {
    readyWith([estimate()])
    setSaving('m1')
    setSaving(null)
    expect(autoApplyWebOption('m1', 'r1', option, null, null)).toBe(true)
  })

  it('the next meal is never held by the last one', () => {
    readyWith([estimate()])
    setSaving('m1')
    reset()
    readyWith([estimate()])
    expect(autoApplyWebOption('m1', 'r1', option, null, null)).toBe(true)
  })
})

describe('applyWebOption — per-serving to per-100g', () => {
  const option = {
    label: 'Spicy Chicken Sandwich',
    serving_g: 232,
    serving_desc: '1 sandwich (232 g)',
    calories_kcal: 450,
    protein_g: 28,
    carbs_g: 45,
    fat_g: 19,
    fiber_g: 3,
    sodium_mg: 1650,
  }

  it('round-trips: snapshot x grams / 100 recovers the published per-serving values', () => {
    readyWith([row({ isEstimate: true, sourceFoodId: null })])
    applyWebOption('m1', 'r1', option, 'https://www.chick-fil-a.com/nutrition')

    const r = readyPhase().result.meal.ingredients[0]!
    expect(r.grams).toBe(232)
    expect((r.nutrientSnapshot.kcal * r.grams) / 100).toBeCloseTo(450, 6)
    expect((r.nutrientSnapshot.protein_g * r.grams) / 100).toBeCloseTo(28, 6)
    expect((r.nutrientSnapshot.sodium_mg! * r.grams) / 100).toBeCloseTo(1650, 6)
  })

  it('upgrades provenance: cited web row, no longer an AI estimate', () => {
    readyWith([row({ isEstimate: true, sourceFoodId: null })])
    applyWebOption('m1', 'r1', option, 'https://www.chick-fil-a.com/nutrition')
    const r = readyPhase().result.meal.ingredients[0]!
    expect(r.origin).toBe('web_lookup')
    expect(r.isEstimate).toBe(false)
    expect(r.sourceUrl).toContain('chick-fil-a.com')
    expect(r.displayName).toBe('Spicy Chicken Sandwich')
  })

  it('keeps a weight the user stated, and scales the published serving to it', () => {
    readyWith([row({ grams: 116, gramPathway: 'user_edited', isEstimate: true, sourceFoodId: null })])
    applyWebOption('m1', 'r1', option, 'https://www.chick-fil-a.com/nutrition')
    const r = readyPhase().result.meal.ingredients[0]!
    expect(r.grams).toBe(116)
    // Half the published 232 g sandwich is half its 450 kcal.
    expect((r.nutrientSnapshot.kcal * r.grams) / 100).toBeCloseTo(225, 6)
  })

  it('keeps the current grams when the source lists no serving weight', () => {
    readyWith([row({ grams: 200 })])
    applyWebOption('m1', 'r1', { ...option, serving_g: null }, null)
    const r = readyPhase().result.meal.ingredients[0]!
    expect(r.grams).toBe(200)
    // The per-serving values are then spread over those 200 g.
    expect((r.nutrientSnapshot.kcal * r.grams) / 100).toBeCloseTo(450, 6)
  })

  it('a nutrient the source does not list stays null — never a fabricated zero', () => {
    readyWith([row()])
    applyWebOption('m1', 'r1', { ...option, fiber_g: null, sodium_mg: null }, null)
    const r = readyPhase().result.meal.ingredients[0]!
    expect(r.nutrientSnapshot.fiber_g).toBeNull()
    expect(r.nutrientSnapshot.sodium_mg).toBeNull()
  })
})

describe('setWebLookup', () => {
  it('attaches per-row lookup state on the ready phase only', () => {
    setWebLookup('m1', 'r1', { status: 'running' })
    expect(getPhase().kind).toBe('idle')

    readyWith([row()])
    setWebLookup('m1', 'r1', { status: 'running' })
    expect(readyPhase().webLookups['r1']).toEqual({ status: 'running' })
  })
})

describe('a lookup from another scan', () => {
  const option = { label: 'Other', serving_g: 100, serving_desc: null, calories_kcal: 300, protein_g: 10, carbs_g: 40, fat_g: 10, fiber_g: null, sodium_mg: null }

  it('changes nothing when it carries another meal id', () => {
    readyWith([row()])
    const before = readyPhase()
    setWebLookup('meal-old', 'r1', { status: 'failed' })
    applyWebOption('meal-old', 'r1', option, null)
    expect(readyPhase()).toBe(before)
  })

  it('works as before with the current meal id', () => {
    readyWith([row()])
    setWebLookup('m1', 'r1', { status: 'failed' })
    applyWebOption('m1', 'r1', option, null)
    const p = readyPhase()
    expect(p.webLookups['r1']).toEqual({ status: 'failed' })
    expect(p.result.meal.ingredients[0]!.displayName).toBe('Other')
  })
})

describe('lastLookupOutcome', () => {
  it('keeps the last settled lookup, with its failure code', () => {
    readyWith([row()])
    setWebLookup('m1', 'r1', { status: 'failed', code: 'offline' })
    setWebLookup('m1', 'r1', { status: 'running' })
    expect(lastLookupOutcome()).toEqual({ status: 'failed', code: 'offline' })
  })
})

describe('ScanPhase mode preservation', () => {
  it('preserves scan mode across phases', () => {
    setPhase({ kind: 'captured', photoUri: 'file://photo.jpg', mode: 'text' })
    const captured = getPhase()
    expect(captured.kind).toBe('captured')
    if (captured.kind === 'captured') {
      expect(captured.mode).toBe('text')
    }

    setPhase({ kind: 'analyzing', photoUri: 'file://photo.jpg', stage: 'identifying', mode: 'text' })
    const analyzing = getPhase()
    expect(analyzing.kind).toBe('analyzing')
    if (analyzing.kind === 'analyzing') {
      expect(analyzing.mode).toBe('text')
    }

    setPhase({
      kind: 'failed',
      photoUri: 'file://photo.jpg',
      code: 'SCAN-OFFLINE',
      message: 'Network error',
      canRetry: true,
      mode: 'text',
    })
    const failed = getPhase()
    expect(failed.kind).toBe('failed')
    if (failed.kind === 'failed') {
      expect(failed.mode).toBe('text')
      expect(failed.canRetry).toBe(true)
    }
  })
})


describe('applyCandidate', () => {
  it('swaps the food, keeps the grams, and recomputes totals', () => {
    readyWith([row({ grams: 200, isEstimate: true, origin: 'vision_model' })])
    applyCandidate('r1', {
      foodId: '42',
      nutrientSnapshot: { kcal: 120, protein_g: 22, fat_g: 3, carbs_g: 0, fiber_g: null, sugar_g: null, sodium_mg: 60 },
    })
    const r = readyPhase().result.meal.ingredients[0]!
    expect(r).toMatchObject({ sourceFoodId: '42', grams: 200, isEstimate: false, origin: 'db_search' })
    // Displayed kcal is reconciled from displayed macros (2 × (22×4 + 3×9) = 230), the store's invariant.
    expect(Math.round(readyPhase().result.totals.kcal)).toBe(230)
  })
})

describe('bands follow their row', () => {
  const three = () => [
    row({ id: 'a', bandHalfPct: 0.1 }),
    row({ id: 'b', bandHalfPct: 0.3 }),
    row({ id: 'c', bandHalfPct: 0.5 }),
  ]

  it('removing the first of three rows leaves the others on their own bands', () => {
    readyWith(three())
    removeRow('a')
    const p = readyPhase()
    expect(Object.keys(p.bands)).toEqual(['b', 'c'])
    expect(p.bands.b!.halfPct).toBe(0.3)
    expect(p.bands.c!.halfPct).toBe(0.5)
    // The meal band is what a fresh computation over the remaining rows gives.
    const fresh = mealBand(p.result.meal.ingredients.map((r) => ({ kcal: kcalOf(r), band: p.bands[r.id]! })))
    expect(p.result.mealBand).toEqual(fresh)
    expect(p.result.mealBand.halfPct).toBeCloseTo(mealBand([
      { kcal: 280.5, band: { halfPct: 0.3, tier: 'moderate', reasons: [] } },
      { kcal: 280.5, band: { halfPct: 0.5, tier: 'very_wide', reasons: [] } },
    ]).halfPct, 6)
  })

  it('an added row gets its own band and disturbs no other', () => {
    readyWith(three())
    addRow(row({ id: 'added', origin: 'db_search', bandHalfPct: 0 }))
    const p = readyPhase()
    expect(p.bands.added!.tier).toBe('none')
    expect(p.bands.b!.halfPct).toBe(0.3)
  })

  it('a food added from the database joins the totals with no range, at the weight the user set', () => {
    readyWith(three())
    const before = readyPhase().result.totals.kcal
    addFood({ foodId: 7, displayName: 'Olive oil', grams: 14, nutrientSnapshot: { kcal: 884, protein_g: 0, fat_g: 100, carbs_g: 0, fiber_g: 0, sugar_g: 0, sodium_mg: 0 } })
    addFood({ foodId: 7, displayName: 'Olive oil', grams: 14, nutrientSnapshot: { kcal: 884, protein_g: 0, fat_g: 100, carbs_g: 0, fiber_g: 0, sugar_g: 0, sodium_mg: 0 } })
    const p = readyPhase()
    const added = p.result.meal.ingredients.slice(3)
    expect(new Set(added.map((r) => r.id)).size).toBe(2)
    expect(added[0]).toMatchObject({ sourceFoodId: '7', origin: 'db_search', gramPathway: 'user_edited', isEstimate: false })
    expect(p.bands[added[0]!.id]!.tier).toBe('none')
    expect(p.result.totals.kcal).toBeGreaterThan(before + 200)
  })

  it('a barcode-exact row shows no band at all', () => {
    readyWith([row({ origin: 'barcode', gramPathway: 'packaged_exact', bandHalfPct: 0.05 })])
    expect(readyPhase().bands.r1!.tier).toBe('none')
    expect(readyPhase().result.mealBand.tier).toBe('none')
  })
})

describe('bands that act', () => {
  const stirFry = { canonical_food_key: 'chicken stir fry with vegetables' }

  it('a typed weight narrows that row, marks it user-edited, and stores the new width on the row', () => {
    readyWith([row(), row({ id: 'r2' })], { r1: seen(stirFry), r2: seen(stirFry) })
    const before = readyPhase()
    editGrams('r1', 200)
    const after = readyPhase()
    expect(after.bands.r1!.halfPct).toBeLessThan(before.bands.r1!.halfPct)
    expect(after.bands.r2!).toEqual(before.bands.r2!)
    const r1 = after.result.meal.ingredients[0]!
    expect(r1.gramPathway).toBe('user_edited')
    expect(r1.bandHalfPct).toBe(after.bands.r1!.halfPct)
    expect(after.result.mealBand.halfPct).toBeLessThan(before.result.mealBand.halfPct)
  })

  it('confirming the same weight (the ×1 chip) narrows without changing the calories', () => {
    readyWith([row()], { r1: seen() })
    const before = readyPhase()
    editGrams('r1', before.result.meal.ingredients[0]!.grams)
    const after = readyPhase()
    expect(after.result.totals.kcal).toBe(before.result.totals.kcal)
    expect(after.bands.r1!.tier).toBe('none')
  })

  it('choosing a database food narrows an unmatched row', () => {
    readyWith([row({ isEstimate: true, sourceFoodId: null })], { r1: seen() })
    const before = readyPhase().bands.r1!.halfPct
    applyCandidate('r1', {
      foodId: '42',
      nutrientSnapshot: { kcal: 120, protein_g: 22, fat_g: 3, carbs_g: 0, fiber_g: null, sugar_g: null, sodium_mg: 60 },
    })
    expect(readyPhase().bands.r1!.halfPct).toBeLessThan(before)
  })

  it('choosing a food settles a provisional match', () => {
    readyWith([row({ assumptions: [{ type: PROVISIONAL_MATCH, userConfirmed: false }] })], {
      r1: { ...seen(), matchSpreadPct: 0.3 },
    })
    const before = readyPhase().bands.r1!.halfPct
    applyCandidate('r1', { foodId: '42', nutrientSnapshot: row().nutrientSnapshot })
    const p = readyPhase()
    expect(p.bands.r1!.halfPct).toBeLessThan(before)
    expect(p.result.meal.ingredients[0]!.assumptions).toEqual([{ type: PROVISIONAL_MATCH, userConfirmed: true }])
  })

  it('published facts replace the photo estimate and its band', () => {
    readyWith([row({ isEstimate: true, sourceFoodId: null })], { r1: seen(stirFry) })
    applyWebOption(
      'm1',
      'r1',
      { label: 'Stir fry bowl', serving_g: 300, serving_desc: null, calories_kcal: 450, protein_g: 28, carbs_g: 45, fat_g: 19, fiber_g: 3, sodium_mg: 900 },
      'https://example.com/nutrition',
    )
    expect(readyPhase().bands.r1!).toMatchObject({ halfPct: 0.1, tier: 'tight' })
  })

  describe('answering the oil question', () => {
    const oilQuestion = (): ScanQuestion => ({
      question: QUESTION_BANK.find((q) => q.id === 'cooking_oil')!,
      text: 'Was this cooked with oil or butter?',
      expectedValue: 100,
      state: 'highlighted',
      appliedDefault: null,
      disclosure: '',
      rowId: 'item-0',
    })
    const friedWithOil = () =>
      readyWith(
        [
          row({ id: 'item-0' }),
          row({ id: 'item-0-oil', origin: 'assumption_filler', bandHalfPct: 0.5, nutrientSnapshot: { kcal: 884, protein_g: 0, fat_g: 100, carbs_g: 0, fiber_g: 0, sodium_mg: 0 }, grams: 10 }),
        ],
        { 'item-0': seen({ cooking_method_cues: ['deep_fried_color'] }) },
      )

    it('"none" removes the assumed oil, narrows the row and drops its upward lean', () => {
      friedWithOil()
      const before = readyPhase().bands['item-0']!
      expect(before.skewUp).toBe(HIDDEN_ENERGY_SKEW)
      answerQuestion(oilQuestion(), 'none')
      const p = readyPhase()
      expect(p.result.meal.ingredients.map((r) => r.id)).toEqual(['item-0'])
      expect(p.bands['item-0']!.halfPct).toBeLessThan(before.halfPct)
      expect(p.bands['item-0']!.skewUp).toBeUndefined()
      expect(p.result.meal.ingredients[0]!.assumptions).toContainEqual({ type: COOKING_FAT, userConfirmed: true })
    })

    it('"a little" confirms the oil already counted and narrows the row', () => {
      friedWithOil()
      const before = readyPhase().bands['item-0']!
      answerQuestion(oilQuestion(), 'little')
      const p = readyPhase()
      expect(p.result.meal.ingredients).toHaveLength(2)
      expect(p.result.meal.ingredients[1]!.grams).toBe(10)
      expect(p.bands['item-0']!.halfPct).toBeLessThan(before.halfPct)
    })

    it("answering 'lots' to the oil question raises fat, and 'a little' afterwards restores the fried amount", () => {
      friedWithOil()
      const before = readyPhase()
      answerQuestion(oilQuestion(), 'lots')
      const p = readyPhase()
      expect(p.result.totals.fat_g).toBeGreaterThan(before.result.totals.fat_g)
      expect(p.result.meal.ingredients.find((r) => r.id === 'item-0-oil')!.grams).toBe(28)
      expect(p.bands['item-0']!.halfPct).toBeLessThan(before.bands['item-0']!.halfPct)
      answerQuestion(oilQuestion(), 'little')
      expect(readyPhase().result.meal.ingredients.find((r) => r.id === 'item-0-oil')!.grams).toBe(10)
      expect(readyPhase().result.totals.fat_g).toBe(before.result.totals.fat_g)
    })

    it('"a lot" never lowers oil already counted above 2 tbsp', () => {
      readyWith(
        [row({ id: 'item-0' }), row({ id: 'item-0-oil', origin: 'assumption_filler', nutrientSnapshot: { kcal: 884, protein_g: 0, fat_g: 100, carbs_g: 0, fiber_g: 0, sodium_mg: 0 }, grams: 37.5 })],
        { 'item-0': seen({ cooking_method_cues: ['deep_fried_color'] }) },
      )
      answerQuestion(oilQuestion(), 'lots')
      expect(readyPhase().result.meal.ingredients.find((r) => r.id === 'item-0-oil')!.grams).toBe(37.5)
    })

    describe('a dish with no oil row (typical oil is in the estimate)', () => {
      const stirFry = () => readyWith([row({ id: 'item-0' })], { 'item-0': seen({ canonical_food_key: 'chicken stir fry', cooking_method_cues: [] }) })

      it('"none visible" and "a little" change no numbers', () => {
        for (const value of ['none', 'little']) {
          stirFry()
          const before = readyPhase().result.totals
          answerQuestion(oilQuestion(), value)
          const p = readyPhase()
          expect(p.result.meal.ingredients.map((r) => r.id)).toEqual(['item-0'])
          expect(p.result.totals).toEqual(before)
        }
      })

      it('"a lot" adds one 14 g oil row, never two, and another answer removes it', () => {
        stirFry()
        const before = readyPhase().result.totals
        answerQuestion(oilQuestion(), 'lots')
        answerQuestion(oilQuestion(), 'lots')
        const added = readyPhase().result.meal.ingredients.filter((r) => r.origin === 'assumption_filler')
        expect(added.map((r) => r.grams)).toEqual([14])
        expect(readyPhase().result.totals.fat_g).toBeGreaterThan(before.fat_g)
        answerQuestion(oilQuestion(), 'little')
        expect(readyPhase().result.meal.ingredients.map((r) => r.id)).toEqual(['item-0'])
        expect(readyPhase().result.totals).toEqual(before)
        answerQuestion(oilQuestion(), 'lots')
        answerQuestion(oilQuestion(), 'none')
        expect(readyPhase().result.meal.ingredients.map((r) => r.id)).toEqual(['item-0'])
      })
    })
  })

  describe('answering the gram question', () => {
    const gramQuestion = (): ScanQuestion => ({
      question: { ...QUESTION_BANK.find((q) => q.id === 'gram_disagreement')!, options: [{ label: '140 g', value: '140' }, { label: '220 g', value: '220' }] },
      text: 'Does this look more like 140 g or 220 g?',
      expectedValue: 100,
      state: 'highlighted',
      appliedDefault: null,
      disclosure: '',
      rowId: 'item-0',
    })

    it('tapping a gram answer sets that row to it as a confirmed weight', () => {
      readyWith([row({ id: 'item-0', grams: 140 })], { 'item-0': seen() })
      answerQuestion(gramQuestion(), '220')
      const r = readyPhase().result.meal.ingredients[0]!
      expect(r.grams).toBe(220)
      expect(r.gramPathway).toBe('user_edited')
    })

    it('a gram answer that is not a positive number changes nothing', () => {
      readyWith([row({ id: 'item-0', grams: 140 })], { 'item-0': seen() })
      for (const v of ['higher_weighted', '0', '-5', '']) answerQuestion(gramQuestion(), v)
      const r = readyPhase().result.meal.ingredients[0]!
      expect(r.grams).toBe(140)
      expect(r.gramPathway).not.toBe('user_edited')
    })
  })
})

describe('after a failed Fix', () => {
  it('the next edit clears the Not Updated notice', () => {
    readyWith([row()])
    const p = readyPhase()
    setPhase({ ...p, fixFailure: { code: 'SCAN-OFFLINE', message: 'No connection to the provider.' } })
    editGrams('r1', 200)
    expect(readyPhase().fixFailure).toBeUndefined()
  })

  it('a lookup that was running is not put back as running: its result was dropped', () => {
    const shown = { status: 'done' as const, result: { found: true, source_url: null, options: [], question: null }, appliedIndex: null }
    expect(settledLookups({ a: { status: 'running' }, b: shown, c: { status: 'failed' } })).toEqual({
      a: { status: 'failed', code: 'LOOKUP-INTERRUPTED' },
      b: shown,
      c: { status: 'failed' },
    })
  })
})

describe('a label photo added in review', () => {
  const labelRow = row({
    id: 'r1',
    displayName: 'Protein yoghurt drink',
    sourceFoodId: null,
    grams: 360,
    nutrientSnapshot: { kcal: 96, protein_g: 9, fat_g: 2.2, carbs_g: 10, fiber_g: null, sugar_g: null, sodium_mg: null },
    origin: 'label_ocr',
    gramPathway: 'packaged_exact',
    bandHalfPct: 0,
    isEstimate: false,
  })
  const read = { row: labelRow, pack: { amount: 360, unit: 'ml' as const }, amountIsServing: false }
  const facts = { name: 'Protein yoghurt drink', brand: 'Almarai', pack: null, label: 'reading' as const }
  const withFacts = () => setPhase({ ...readyPhase(), printed: { r1: facts }, meta: { provider: 'anthropic', model: 'm', inputTokens: 1, outputTokens: 2, costUsd: 0.01, promptVersion: 'v' } })

  it('replaces the numbers and keeps an amount the user typed; other rows are untouched', () => {
    readyWith([row({ isEstimate: true, origin: 'vision_model' }), row({ id: 'r2' })], { r1: seen() })
    withFacts()
    editGrams('r1', 250)
    const other = readyPhase().result.meal.ingredients[1]
    expect(applyLabelRow('m1', 'r1', read, 'k')).toBe(true)
    const p = readyPhase()
    expect(p.result.meal.ingredients[0]).toMatchObject({ origin: 'label_ocr', grams: 250, gramPathway: 'user_edited', nutrientSnapshot: labelRow.nutrientSnapshot })
    expect(p.result.meal.ingredients[1]).toBe(other)
    expect(p.result.items[0]).toMatchObject({ resolution: 'barcode' })
    expect(p.result.items[0]!.bandInput).toBeUndefined()
    expect(p.printed?.['r1']).toEqual({ ...facts, pack: read.pack, label: 'applied', panelKey: 'k' })
    expect(p.result.totals.protein_g).toBeCloseTo(9 * 2.5 + 31 * 1.7, 0)
  })

  it('a scanned amount far from one serving stays: the label gives the numbers, not the amount', () => {
    const serving = { ...read, row: { ...labelRow, grams: 30 }, amountIsServing: true }
    readyWith([row({ grams: 300, isEstimate: true, origin: 'vision_model', gramPathway: 'model_guess', bandHalfPct: 0.4 })])
    withFacts()
    expect(applyLabelRow('m1', 'r1', serving, 'k')).toBe(true)
    const r = readyPhase().result.meal.ingredients[0]!
    expect(r).toMatchObject({ origin: 'label_ocr', grams: 300, gramPathway: 'model_guess', nutrientSnapshot: labelRow.nutrientSnapshot })
    // The amount is still an estimate: never the label's 5% range.
    expect(r.bandHalfPct).toBe(0.4)
  })

  it('drops the row\'s extra rows, questions and lookup', () => {
    readyWith([row(), row({ id: 'r1-oil' })])
    const p0 = readyPhase()
    setPhase({ ...p0, printed: { r1: facts }, webLookups: { r1: { status: 'running' } }, result: { ...p0.result, questions: [{ rowId: 'r1' } as ScanQuestion] } })
    applyLabelRow('m1', 'r1', read, 'k')
    const p = readyPhase()
    expect(p.result.meal.ingredients.map((r) => r.id)).toEqual(['r1'])
    expect(p.result.questions).toEqual([])
    expect(p.webLookups['r1']).toBeUndefined()
  })

  it('returns false and writes nothing for a removed row or another meal', () => {
    readyWith([row(), row({ id: 'r2' })])
    withFacts()
    removeRow('r1')
    const before = readyPhase()
    expect(applyLabelRow('m1', 'r1', read, 'k')).toBe(false)
    expect(applyLabelRow('meal-old', 'r2', read, 'k')).toBe(false)
    expect(readyPhase()).toBe(before)
  })

  it('a late lookup never overwrites label numbers', () => {
    readyWith([labelRow])
    const before = readyPhase()
    setWebLookup('m1', 'r1', { status: 'running' })
    expect(readyPhase().webLookups).toBe(before.webLookups)
    const option = { label: 'Other', serving_g: 100, serving_desc: null, calories_kcal: 300, protein_g: 10, carbs_g: 40, fat_g: 10, fiber_g: null, sodium_mg: null }
    expect(autoApplyWebOption('m1', 'r1', option, null, null)).toBe(false)
    expect(readyPhase().result.meal.ingredients[0]).toBe(before.result.meal.ingredients[0])
  })

  it('the note and the cost land only on the matching meal', () => {
    readyWith([row()])
    withFacts()
    setLabelNote('meal-old', 'r1', 'unreadable')
    addScanCost('meal-old', { inputTokens: 5, outputTokens: 5, costUsd: 1 })
    expect(readyPhase().printed?.['r1']?.label).toBe('reading')
    expect(readyPhase().meta).toMatchObject({ inputTokens: 1, costUsd: 0.01 })
    setLabelNote('m1', 'r1', 'unreadable')
    addScanCost('m1', { inputTokens: 5, outputTokens: 5, costUsd: 0.02 })
    expect(readyPhase().printed?.['r1']?.label).toBe('unreadable')
    expect(readyPhase().meta).toMatchObject({ inputTokens: 6, outputTokens: 7 })
    expect(readyPhase().meta!.costUsd).toBeCloseTo(0.03, 10)
  })
})
