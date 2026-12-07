import { describe, expect, it } from 'vitest'
import { LabelPayloadZ } from '@nutai/core-schema'
import { AMOUNT_ML } from '@nutai/core-schema'
import { fillZeroKcalMacros, labelEnergyRead, labelWasRead, needsRetake, opensSetup, readLabel } from './label-core'

// A US diet-soda panel: "Calories 0 ... Not a significant source of fat or protein". The prompt says an
// unlisted nutrient is null, so the model sends null for the macros the panel leaves out.
const dietSoda = {
  product_name: 'Diet Cola',
  serving_desc: '1 can (355 mL)',
  serving_g: 355,
  servings_per_container: 1,
  per_serving: { calories_kcal: 0, protein_g: null, carbs_g: 0, fat_g: null, fiber_g: null, sugar_g: 0, sodium_mg: 40 },
}
// What the prompt tells the model to send for a photo that is not a label.
const notALabel = {
  product_name: null,
  serving_desc: null,
  serving_g: null,
  servings_per_container: null,
  per_serving: { calories_kcal: 0, protein_g: 0, carbs_g: 0, fat_g: 0, fiber_g: null, sugar_g: null, sodium_mg: null },
}

describe('fillZeroKcalMacros', () => {
  it('lets a 0 kcal label with unlisted macros parse, as zero', () => {
    expect(LabelPayloadZ.safeParse(dietSoda).success).toBe(false)
    const parsed = LabelPayloadZ.safeParse(fillZeroKcalMacros(dietSoda))
    expect(parsed.success).toBe(true)
    expect(parsed.data?.per_serving).toMatchObject({ calories_kcal: 0, protein_g: 0, carbs_g: 0, fat_g: 0 })
  })
  it('leaves a missing macro missing when the label has calories', () => {
    const withKcal = { ...dietSoda, per_serving: { ...dietSoda.per_serving, calories_kcal: 140 } }
    expect(LabelPayloadZ.safeParse(fillZeroKcalMacros(withKcal)).success).toBe(false)
  })
  it('passes through anything that is not a label-shaped object', () => {
    expect(fillZeroKcalMacros(null)).toBe(null)
    expect(fillZeroKcalMacros('x')).toBe('x')
  })
})

describe('labelWasRead', () => {
  it('accepts a real all-zero label', () => {
    expect(labelWasRead(LabelPayloadZ.parse(fillZeroKcalMacros(dietSoda)))).toBe(true)
  })
  it('refuses the not-a-label reply', () => {
    expect(labelWasRead(LabelPayloadZ.parse(notALabel))).toBe(false)
  })
  it('accepts a panel with numbers even if no serving line was read', () => {
    const noServing = { ...notALabel, per_serving: { ...notALabel.per_serving, calories_kcal: 140, carbs_g: 39 } }
    expect(labelWasRead(LabelPayloadZ.parse(noServing))).toBe(true)
  })
})

const zero = { calories_kcal: 0, protein_g: 0, carbs_g: 0, fat_g: 0 }

describe('labelEnergyRead', () => {
  it('accepts a 0 kcal label whose macros are near zero (diet soda, black coffee)', () => {
    expect(labelEnergyRead(zero)).toBe(true)
    expect(labelEnergyRead({ ...zero, protein_g: 0.3, carbs_g: 0.5 })).toBe(true)
  })
  it('refuses a 0 kcal label with substantial macros', () => {
    expect(labelEnergyRead({ ...zero, carbs_g: 20 })).toBe(false)
    expect(labelEnergyRead({ ...zero, protein_g: 1, fat_g: 1 })).toBe(false)
  })
  it('refuses negative or non-finite values', () => {
    expect(labelEnergyRead({ ...zero, calories_kcal: -5 })).toBe(false)
    expect(labelEnergyRead({ ...zero, calories_kcal: Number.NaN })).toBe(false)
    expect(labelEnergyRead({ calories_kcal: 100, protein_g: Number.POSITIVE_INFINITY, carbs_g: 0, fat_g: 0 })).toBe(false)
    expect(labelEnergyRead({ calories_kcal: 100, protein_g: 0, carbs_g: -1, fat_g: 0 })).toBe(false)
  })
  it('accepts an ordinary label', () => {
    expect(labelEnergyRead({ calories_kcal: 140, protein_g: 0, carbs_g: 39, fat_g: 0 })).toBe(true)
  })
})

const per = { calories_kcal: 120, protein_g: 3, carbs_g: 20, fat_g: 3, fiber_g: null, sugar_g: 5, sodium_mg: null }
const panel = (over: Record<string, unknown> = {}, perOver: Record<string, unknown> = {}) => ({
  product_name: null,
  serving_desc: null,
  serving_g: null,
  servings_per_container: null,
  per_serving: { ...per, ...perOver },
  ...over,
})
const ok = (raw: unknown) => {
  const r = readLabel(raw, 'r1')
  if (!r.ok) throw new Error(`expected ok, got ${r.code}`)
  return r.row
}
const fail = (raw: unknown) => {
  const r = readLabel(raw, 'r1')
  if (r.ok) throw new Error('expected failure')
  return r
}
const totalKcal = (row: { grams: number; nutrientSnapshot: { kcal: number } }) => (row.nutrientSnapshot.kcal * row.grams) / 100

describe('readLabel', () => {
  it('per serving in g: 30 g, 120 kcal -> 30 g row at 400 kcal per 100 g', () => {
    const row = ok(panel({ serving_g: 30, product_name: 'Granola' }))
    expect(row).toMatchObject({
      id: 'r1', grams: 30, displayName: 'Granola', origin: 'label_ocr', gramPathway: 'packaged_exact',
      bandHalfPct: 0.05, isEstimate: false, sourceFoodId: null,
    })
    expect(row.nutrientSnapshot.kcal).toBeCloseTo(400)
    expect(row.assumptions).toEqual([])
  })
  it('per serving in ml: 250 ml, 110 kcal -> an ml row whose total is 110 kcal', () => {
    const row = ok(panel({ serving_ml: 250 }, { calories_kcal: 110, protein_g: 0, carbs_g: 27, fat_g: 0, sugar_g: 27 }))
    expect(row.displayName).toBe('Labeled item')
    expect(totalKcal(row)).toBeCloseTo(110)
    expect(row.assumptions).toEqual([{ type: AMOUNT_ML, gPerMl: 1, userConfirmed: true }])
  })
  it('per 100 g only: serving_g 100 reads', () => {
    const row = ok(panel({ serving_g: 100 }))
    expect(row.grams).toBe(100)
    expect(row.nutrientSnapshot.kcal).toBeCloseTo(120)
  })
  it('per 100 ml with a 200 ml pack: 200 ml row, twice the per-100 values', () => {
    const row = ok(panel({ serving_ml: 100, pack_net_amount: 200, pack_net_unit: 'ml' }))
    expect(row.grams).toBe(200)
    expect(row.nutrientSnapshot.kcal).toBeCloseTo(120)
    expect(totalKcal(row)).toBeCloseTo(240)
    expect(row.assumptions).toEqual([{ type: AMOUNT_ML, gPerMl: 1, userConfirmed: true }])
  })
  it('per 100 ml milk with a 200 ml pack uses the milk density, 1.03', () => {
    const row = ok(panel({ product_name: 'Milk', serving_ml: 100, pack_net_amount: 200, pack_net_unit: 'ml' }))
    expect(row.grams).toBeCloseTo(206)
    expect(totalKcal(row)).toBeCloseTo(240)
    expect(row.assumptions).toEqual([{ type: AMOUNT_ML, gPerMl: 1.03, userConfirmed: true }])
  })
  it('a multi-serving pack defaults to one serving', () => {
    expect(ok(panel({ serving_g: 30, pack_net_amount: 500, pack_net_unit: 'g', servings_per_container: 16 })).grams).toBe(30)
    expect(ok(panel({ serving_ml: 250, pack_net_amount: 1000, pack_net_unit: 'ml', servings_per_container: 4 })).grams).toBe(250)
  })
  it('a single-serve pack is the whole pack, even when the panel counts servings', () => {
    const can = ok(panel({ serving_ml: 100, pack_net_amount: 330, pack_net_unit: 'ml', servings_per_container: 3.3 }))
    expect(can.grams).toBe(330)
    expect(can.assumptions).toEqual([{ type: AMOUNT_ML, gPerMl: 1, userConfirmed: true }])
    expect(ok(panel({ serving_g: 30, pack_net_amount: 60, pack_net_unit: 'g', servings_per_container: 2 })).grams).toBe(60)
    expect(ok(panel({ serving_g: 30, pack_net_amount: 500, pack_net_unit: 'g', servings_per_container: 1 })).grams).toBe(500)
  })
  it('with no servings line, a big pack starts at one serving and a single-serve pack at the pack', () => {
    // A per-100 g panel on a 500 g bag (common on EU and GCC packs): 100 g, not the whole bag.
    const bag = ok(panel({ serving_g: 100, pack_net_amount: 500, pack_net_unit: 'g' }))
    expect(bag.grams).toBe(100)
    expect(bag.nutrientSnapshot.kcal).toBeCloseTo(120)
    expect(ok(panel({ serving_g: 30, pack_net_amount: 500, pack_net_unit: 'g' })).grams).toBe(30)
    const can = ok(panel({ serving_ml: 100, pack_net_amount: 330, pack_net_unit: 'ml' }))
    expect(can.grams).toBe(330)
    expect(can.assumptions).toEqual([{ type: AMOUNT_ML, gPerMl: 1, userConfirmed: true }])
    expect(ok(panel({ serving_g: 100, pack_net_amount: 250, pack_net_unit: 'g' })).grams).toBe(250)
    expect(ok(panel({ serving_g: 30 })).grams).toBe(30)
  })
  it('ignores a pack amount outside the gram bounds', () => {
    const row = ok(panel({ serving_g: 30, pack_net_amount: 5000, pack_net_unit: 'g' }))
    expect(row.grams).toBe(30)
  })
  it('rejects only when neither serving_g nor serving_ml is printed', () => {
    const r = fail(panel())
    expect(r.code).toBe('LABEL-NO-SERVING')
    expect(r.message).toBe(
      'The label was read, but it prints no serving size in grams or ml, so the numbers cannot be scaled. Include the serving-size line in the photo.',
    )
    expect(readLabel(panel({ serving_ml: 250 }), 'r1').ok).toBe(true)
  })
  it('sugar above carbs, or kJ read as kcal, is LABEL-IMPLAUSIBLE', () => {
    const sugar = fail(panel({ serving_g: 30 }, { sugar_g: 30 }))
    expect(sugar.code).toBe('LABEL-IMPLAUSIBLE')
    expect(sugar.message).toBe("These numbers don't add up. Retake the photo closer to the table.")
    const kj = fail(panel({ serving_g: 30 }, { calories_kcal: 500, protein_g: 5, carbs_g: 20, fat_g: 2, sugar_g: null }))
    expect(kj.code).toBe('LABEL-IMPLAUSIBLE')
  })
  it('a reply without serving_ml or pack fields still reads', () => {
    expect(readLabel(panel({ serving_g: 30 }), 'r1').ok).toBe(true)
  })
  it('a bad pack or serving_ml field falls back to null instead of failing the read', () => {
    const litre = ok(panel({ serving_g: 30, pack_net_amount: 1, pack_net_unit: 'L' }))
    expect(litre.grams).toBe(30)
    expect(LabelPayloadZ.parse(panel({ serving_g: 30, pack_net_unit: 'L' })).pack_net_unit).toBeNull()
    expect(LabelPayloadZ.parse(panel({ serving_g: 30, pack_net_amount: 0 })).pack_net_amount).toBeNull()
    const ml0 = LabelPayloadZ.parse(panel({ serving_g: 30, serving_ml: 0 }))
    expect(ml0.serving_ml).toBeNull()
    expect(ok(panel({ serving_g: 30, serving_ml: 0 })).grams).toBe(30)
    expect(fail(panel({ serving_ml: 0 })).code).toBe('LABEL-NO-SERVING')
  })
  it('keeps the legibility failure for a non-label or bad energy', () => {
    expect(fail({ nonsense: true }).code).toBe('LABEL-NOT-LEGIBLE')
    expect(fail(notALabel).code).toBe('LABEL-NOT-LEGIBLE')
    expect(fail(panel({ serving_g: 30 }, { calories_kcal: 0, carbs_g: 20 })).code).toBe('LABEL-NOT-LEGIBLE')
  })
  it('no failure message contains an em-dash', () => {
    const raws = [{ nonsense: true }, panel(), panel({ serving_g: 30 }, { sugar_g: 30 })]
    for (const raw of raws) expect(fail(raw).message).not.toContain('\u2014')
  })
})

const PER_100_ML = {
  product_name: null,
  serving_desc: 'per 100 ml',
  serving_g: null,
  serving_ml: 100,
  servings_per_container: null,
  pack_net_amount: null,
  pack_net_unit: null,
  per_serving: { calories_kcal: 96, protein_g: 9, carbs_g: 10, fat_g: 2.2, fiber_g: null, sugar_g: null, sodium_mg: null },
}
const PER_100_G = { ...PER_100_ML, serving_desc: 'per 100 g', serving_g: 100, serving_ml: null }

describe('readLabel with the item context', () => {
  it('uses the pack read from the front of the pack when the panel prints none', () => {
    const r = readLabel(PER_100_ML, 'item-0', { pack: { amount: 360, unit: 'ml' } })
    if (!r.ok) throw new Error(r.code)
    const gPerMl = r.row.assumptions.find((a) => a.type === AMOUNT_ML)!.gPerMl!
    expect(r.row.grams / gPerMl).toBeCloseTo(360)
    expect((r.row.nutrientSnapshot.kcal * r.row.grams) / 100).toBeCloseTo(345.6)
    expect((r.row.nutrientSnapshot.protein_g * r.row.grams) / 100).toBeCloseTo(32.4)
    expect(r.pack).toEqual({ amount: 360, unit: 'ml' })
  })
  it('a big pack starts at one serving', () => {
    const r = readLabel(PER_100_G, 'item-0', { pack: { amount: 1000, unit: 'g' } })
    expect(r.ok && r.row.grams).toBe(100)
    expect(r.ok && r.pack).toEqual({ amount: 1000, unit: 'g' })
  })
  it("the panel's own pack wins over the item's", () => {
    const r = readLabel({ ...PER_100_ML, pack_net_amount: 250, pack_net_unit: 'ml' }, 'item-0', { pack: { amount: 360, unit: 'ml' } })
    expect(r.ok && r.pack).toEqual({ amount: 250, unit: 'ml' })
  })
  it("names the row after the item, then the panel, then 'Labeled item'", () => {
    expect((readLabel(PER_100_ML, 'r', { name: 'Protein Yoghurt Drink' }) as { row: { displayName: string } }).row.displayName).toBe('Protein Yoghurt Drink')
    expect((readLabel({ ...PER_100_ML, product_name: 'Laban Up' }, 'r') as { row: { displayName: string } }).row.displayName).toBe('Laban Up')
    expect((readLabel(PER_100_ML, 'r') as { row: { displayName: string } }).row.displayName).toBe('Labeled item')
  })
  it('with no pack anywhere the pack is null', () => {
    const r = readLabel(PER_100_ML, 'r')
    expect(r.ok && r.pack).toBeNull()
  })
  it('an Anthropic panel that leaves out its null fields reads the same as one that sends them', () => {
    const { product_name: _n, serving_desc: _d, serving_g: _g, servings_per_container: _c, pack_net_amount: _a, pack_net_unit: _u, ...rest } = PER_100_ML
    const { fiber_g: _f, sugar_g: _s, sodium_mg: _m, ...per } = PER_100_ML.per_serving
    const absent = { ...rest, per_serving: per }
    const ctx = { pack: { amount: 360, unit: 'ml' as const } }
    const r = readLabel(absent, 'item-0', ctx)
    expect(r).toEqual(readLabel(PER_100_ML, 'item-0', ctx))
    if (!r.ok) throw new Error(r.code)
    expect((r.row.nutrientSnapshot.kcal * r.row.grams) / 100).toBeCloseTo(345.6)
  })
  it('a panel missing a macro still fails', () => {
    const { protein_g: _p, ...per } = PER_100_ML.per_serving
    expect(readLabel({ ...PER_100_ML, per_serving: per }, 'r').ok).toBe(false)
  })
})

describe('needsRetake', () => {
  it('is true for failures the photo causes and false for provider or setup failures', () => {
    expect(needsRetake('MEAL-PHOTO-READ')).toBe(true)
    for (const c of ['SCAN-HTTP-404', 'SCAN-OFFLINE', 'MEAL-REPLY-SHAPE', 'LABEL-NOT-LEGIBLE']) expect(needsRetake(c)).toBe(false)
  })

  it('a photo that does not look like food can be retaken', () => {
    expect(needsRetake('MEAL-NOT-FOOD')).toBe(true)
  })
})

describe('opensSetup', () => {
  it('the photo and describe failure screens offer Set Up Photo Scan for the same four kinds', () => {
    for (const k of ['no-key', 'key-invalid', 'quota-exhausted', 'model-unavailable']) expect(opensSetup(k)).toBe(true)
    for (const k of ['offline', 'error-retryable', 'content-refusal', 'schema-violation', undefined]) expect(opensSetup(k)).toBe(false)
  })
})
