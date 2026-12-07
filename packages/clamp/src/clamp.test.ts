import { describe, expect, it } from 'vitest'
import type { Item, VisionPayload } from '@nutai/core-schema'
import { SCHEMA_VERSION } from '@nutai/core-schema'
import { armsVerifierPass, caloriesFromMacros, clamp, CLAMP_BOUNDS, plausiblePublished, publishedNutritionFlags } from './index.js'

function item(overrides: Partial<Item> = {}): Item {
  return {
    name: 'Grilled chicken breast',
    brand: null,
    canonical_food_key: 'chicken breast, grilled',
    food_form: 'flat',
    qualitative_size: 'medium',
    weight_basis: 'cooked',
    model_gram_estimate: 170,
    identification_confidence: 0.92,
    portion_confidence: 0.55,
    uncertainty_reason: 'none',
    visible_reference_objects: [],
    container: null,
    cooking_method_cues: ['grill_marks'],
    is_beverage: false,
    beverage_category: null,
    legible_label_text: null,
    stated_assumptions: [],
    clarifying_questions: [],
    // 4*53 + 4*0 + 9*6 = 266
    fallback_macros_at_estimate: {
      calories_kcal: 266,
      protein_g: 53,
      carbs_g: 0,
      fat_g: 6,
      fiber_g: 0,
      sodium_mg: 130,
    },
    ...overrides,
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
      portion_confidence: 0.55,
      assumptions: [],
      clarifying_questions: [],
    },
  }
}

describe('clamp', () => {
  it('passes a coherent payload through with no flags', () => {
    const { payload: out, flags } = clamp(payload([item()]))
    expect(flags).toEqual([])
    expect(out.items[0]?.model_gram_estimate).toBe(170)
    expect(out.items[0]?.fallback_macros_at_estimate.calories_kcal).toBe(266)
  })

  it('never mutates its input', () => {
    const input = payload([item({ fallback_macros_at_estimate: {
      calories_kcal: 9999, protein_g: 53, carbs_g: 0, fat_g: 6, fiber_g: 0, sodium_mg: 130,
    } })])
    const snapshot = structuredClone(input)
    clamp(input)
    expect(input).toEqual(snapshot)
  })

  describe('the 27-million-calorie case', () => {
    // The documented headline failure of the app we are replacing. It must not be
    // possible for this to reach a user, and it must be caught by arithmetic
    // rather than by a second model call.
    const absurd = item({
      name: 'Caesar salad',
      model_gram_estimate: 300,
      fallback_macros_at_estimate: {
        calories_kcal: 27_000_000,
        protein_g: 10,
        carbs_g: 15,
        fat_g: 28,
        fiber_g: 3,
        sodium_mg: 600,
      },
    })

    it('replaces the absurd calorie figure with Atwater arithmetic', () => {
      const { payload: out, flags } = clamp(payload([absurd]))
      // 4*10 + 4*15 + 9*28 = 352
      expect(out.items[0]?.fallback_macros_at_estimate.calories_kcal).toBe(352)
      expect(flags).toContainEqual(
        expect.objectContaining({ kind: 'macro_arithmetic_mismatch', original: 27_000_000 }),
      )
    })

    it('leaves no absurd value anywhere in the output', () => {
      const { payload: out } = clamp(payload([absurd]))
      expect(JSON.stringify(out)).not.toContain('27000000')
    })
  })

  describe('gram bounds', () => {
    it('demotes an out-of-bounds estimate to null rather than deleting the item', () => {
      const { payload: out, flags } = clamp(payload([item({ model_gram_estimate: 45_000 })]))
      expect(out.items).toHaveLength(1)
      expect(out.items[0]?.model_gram_estimate).toBeNull()
      expect(out.items[0]?.name).toBe('Grilled chicken breast')
      expect(flags).toContainEqual(
        expect.objectContaining({ kind: 'grams_out_of_bounds', original: 45_000 }),
      )
    })

    it('accepts a value exactly at each boundary', () => {
      const [lo, hi] = CLAMP_BOUNDS.ITEM_GRAMS
      for (const g of [lo, hi]) {
        const { flags } = clamp(payload([item({ model_gram_estimate: g })]))
        expect(flags.filter((f) => f.kind === 'grams_out_of_bounds')).toEqual([])
      }
    })
  })

  describe('macro arithmetic', () => {
    it('tolerates disagreement within the documented tolerance', () => {
      // Atwater says 266; 290 is ~9% off, inside the 15% tolerance.
      const { payload: out, flags } = clamp(
        payload([item({ fallback_macros_at_estimate: {
          calories_kcal: 290, protein_g: 53, carbs_g: 0, fat_g: 6, fiber_g: 0, sodium_mg: 130,
        } })]),
      )
      expect(flags.filter((f) => f.kind === 'macro_arithmetic_mismatch')).toEqual([])
      expect(out.items[0]?.fallback_macros_at_estimate.calories_kcal).toBe(290)
    })

    it('corrects disagreement beyond the tolerance', () => {
      // 400 vs 266 is ~50% off.
      const { payload: out, flags } = clamp(
        payload([item({ fallback_macros_at_estimate: {
          calories_kcal: 400, protein_g: 53, carbs_g: 0, fat_g: 6, fiber_g: 0, sodium_mg: 130,
        } })]),
      )
      expect(out.items[0]?.fallback_macros_at_estimate.calories_kcal).toBe(266)
      expect(flags).toContainEqual(
        expect.objectContaining({ kind: 'macro_arithmetic_mismatch', original: 400, derived: 266 }),
      )
    })

    it('leaves a zero-calorie item alone rather than dividing by zero', () => {
      const { flags } = clamp(
        payload([item({ model_gram_estimate: 250, fallback_macros_at_estimate: {
          calories_kcal: 0, protein_g: 0, carbs_g: 0, fat_g: 0, fiber_g: 0, sodium_mg: 5,
        } })]),
      )
      expect(flags.filter((f) => f.kind === 'macro_arithmetic_mismatch')).toEqual([])
      expect(flags.every((f) => Number.isFinite(f.derived ?? 0))).toBe(true)
    })
  })

  describe('energy density', () => {
    it('flags a physically impossible density', () => {
      // 800 kcal in 10 g = 8000 kcal/100 g. Pure fat is ~884.
      const { flags } = clamp(
        payload([item({ model_gram_estimate: 10, fallback_macros_at_estimate: {
          calories_kcal: 800, protein_g: 0, carbs_g: 0, fat_g: 88.9, fiber_g: 0, sodium_mg: 0,
        } })]),
      )
      expect(flags).toContainEqual(expect.objectContaining({ kind: 'impossible_energy_density' }))
    })

    it('accepts real pure animal fats at USDA’s actual 902 kcal/100g', () => {
      // Found by the golden-query gate against the real corpus: `Fat, beef
      // tallow`, `Lard` and every fish oil in SR Legacy are listed at exactly
      // 902, because USDA applies a food-specific 9.02 kcal/g factor to fat
      // rather than the rounded 9. A 900 ceiling told users their lard was
      // physically impossible.
      const { flags } = clamp(
        payload([item({ name: 'Lard', model_gram_estimate: 100, fallback_macros_at_estimate: {
          calories_kcal: 902, protein_g: 0, carbs_g: 0, fat_g: 100, fiber_g: 0, sodium_mg: 0,
        } })]),
      )
      expect(flags.filter((f) => f.kind === 'impossible_energy_density')).toEqual([])
    })

    it('still catches kJ reported as kcal, which is the failure it exists for', () => {
      // 100 g of chicken at 4.2x its real value — the classic unit confusion.
      const { flags } = clamp(
        payload([item({ model_gram_estimate: 100, fallback_macros_at_estimate: {
          calories_kcal: 4200, protein_g: 250, carbs_g: 0, fat_g: 200, fiber_g: 0, sodium_mg: 0,
        } })]),
      )
      expect(flags.some((f) => f.kind === 'impossible_energy_density')).toBe(true)
    })

    it('does not flag olive oil, which is legitimately near the ceiling', () => {
      // 14 g olive oil, 124 kcal -> ~884 kcal/100 g. Real food, must pass.
      const { flags } = clamp(
        payload([item({ name: 'Olive oil', model_gram_estimate: 14, fallback_macros_at_estimate: {
          calories_kcal: 126, protein_g: 0, carbs_g: 0, fat_g: 14, fiber_g: 0, sodium_mg: 0,
        } })]),
      )
      expect(flags.filter((f) => f.kind === 'impossible_energy_density')).toEqual([])
    })

    it('does not divide by zero when grams were demoted to null', () => {
      const { flags } = clamp(payload([item({ model_gram_estimate: 99_999 })]))
      expect(flags.some((f) => f.kind === 'grams_out_of_bounds')).toBe(true)
      expect(flags.some((f) => f.kind === 'impossible_energy_density')).toBe(false)
    })
  })

  describe('meal ceiling', () => {
    it('flags a globally absurd meal even when every item passes alone', () => {
      // 4 items x 1500 kcal each = 6000, over the 5000 meal ceiling, yet no single
      // item breaches the 3000 item ceiling.
      const heavy = item({ model_gram_estimate: 400, fallback_macros_at_estimate: {
        calories_kcal: 1500, protein_g: 75, carbs_g: 75, fat_g: 100, fiber_g: 0, sodium_mg: 0,
      } })
      const { flags } = clamp(payload([heavy, heavy, heavy, heavy]))
      expect(flags.filter((f) => f.kind === 'item_kcal_out_of_bounds')).toEqual([])
      expect(flags).toContainEqual(
        expect.objectContaining({ kind: 'meal_kcal_out_of_bounds', original: 6000 }),
      )
    })
  })

  describe('armsVerifierPass', () => {
    it('arms on incoherence, not on mere imprecision', () => {
      expect(armsVerifierPass([{ item: 'x', kind: 'impossible_energy_density' }])).toBe(true)
      expect(armsVerifierPass([{ item: null, kind: 'meal_kcal_out_of_bounds' }])).toBe(true)
      expect(armsVerifierPass([{ item: 'x', kind: 'macro_arithmetic_mismatch' }])).toBe(false)
      expect(armsVerifierPass([])).toBe(false)
    })
  })
})

describe('caloriesFromMacros', () => {
  it('applies Atwater 4/4/9', () => {
    expect(caloriesFromMacros({ protein_g: 10, carbs_g: 20, fat_g: 5 })).toBe(165)
  })
})

describe('published nutrition (web, label, barcode) goes through the same bounds', () => {
  // A sane label: 1 cup Greek yogurt, 170 g, 100 kcal, 17 P / 6 C / 0.7 F.
  const sane = { serving_g: 170, calories_kcal: 100, protein_g: 17, carbs_g: 6, fat_g: 0.7 }

  it('passes a sane label', () => {
    expect(publishedNutritionFlags(sane)).toEqual([])
  })

  it('flags kJ read as kcal', () => {
    expect(publishedNutritionFlags({ ...sane, calories_kcal: 418 })).toContain('macro_arithmetic_mismatch')
  })

  it('flags a 1 g serving carrying a full serving of calories', () => {
    expect(publishedNutritionFlags({ ...sane, serving_g: 1 })).toContain('impossible_energy_density')
  })

  it('flags more than 920 kcal per 100 g', () => {
    // 100 g of something claiming 950 kcal, macros consistent with that claim.
    expect(publishedNutritionFlags({ serving_g: 100, calories_kcal: 950, protein_g: 0, carbs_g: 0, fat_g: 105.6 })).toContain('impossible_energy_density')
    // Lard, at USDA's real 902, still passes.
    expect(publishedNutritionFlags({ serving_g: 100, calories_kcal: 902, protein_g: 0, carbs_g: 0, fat_g: 100 })).toEqual([])
  })

  it('flags calories too low for the protein and fat alone (50 kcal for 20 g P + 10 g F)', () => {
    expect(publishedNutritionFlags({ serving_g: 60, calories_kcal: 50, protein_g: 20, carbs_g: 0, fat_g: 10 })).toContain('macro_arithmetic_mismatch')
  })

  it('flags sugar above carbs beyond 1 g or 5 percent', () =>
    expect(publishedNutritionFlags({ ...sane, carbs_g: 6, sugar_g: 8 })).toContain('sugar_exceeds_carbs'))

  it('passes juice: 13 g carbs, 13 g sugar; and sugar within 1 g of rounding', () => {
    const juice = { serving_g: null, calories_kcal: 56, protein_g: 0, carbs_g: 13, fat_g: 0 }
    expect(publishedNutritionFlags({ ...juice, sugar_g: 13 })).toEqual([])
    expect(publishedNutritionFlags({ ...juice, sugar_g: 13.9 })).toEqual([])
  })

  it('ignores sugar when it is not published', () => {
    expect(publishedNutritionFlags({ ...sane, carbs_g: 6, sugar_g: null })).toEqual([])
    expect(publishedNutritionFlags({ ...sane, carbs_g: 6 })).toEqual([])
  })

  it('does not compare fibre with carbs (EU panels exclude fibre from carbohydrate)', () => {
    expect(publishedNutritionFlags({ ...sane, carbs_g: 2, fiber_g: 34 })).toEqual([])
  })

  it('flags non-finite or negative values', () => {
    expect(publishedNutritionFlags({ ...sane, protein_g: Number.NaN })).not.toEqual([])
    expect(publishedNutritionFlags({ ...sane, fat_g: -1 })).not.toEqual([])
    expect(publishedNutritionFlags({ ...sane, calories_kcal: Number.POSITIVE_INFINITY })).not.toEqual([])
  })

  // Carbohydrate supplies 0-4 kcal/g (fibre, sugar alcohols) and alcohol adds 7 kcal/g with no macro.
  it.each([
    ['protein bar (fibre + sugar alcohols)', { serving_g: 60, calories_kcal: 190, protein_g: 21, carbs_g: 22, fat_g: 8 }],
    ['high-fibre tortilla', { serving_g: 45, calories_kcal: 70, protein_g: 5, carbs_g: 19, fat_g: 2.5 }],
    ['fibre cereal', { serving_g: 30, calories_kcal: 60, protein_g: 3, carbs_g: 23, fat_g: 1 }],
    ['beer', { serving_g: 355, calories_kcal: 150, protein_g: 1.6, carbs_g: 13, fat_g: 0 }],
    ['light beer', { serving_g: 355, calories_kcal: 102, protein_g: 1, carbs_g: 5, fat_g: 0 }],
    ['wine', { serving_g: 148, calories_kcal: 125, protein_g: 0.1, carbs_g: 4, fat_g: 0 }],
    ['vodka', { serving_g: 42, calories_kcal: 97, protein_g: 0, carbs_g: 0, fat_g: 0 }],
    ['coconut oil, 130 kcal per 14 g', { serving_g: 14, calories_kcal: 130, protein_g: 0, carbs_g: 0, fat_g: 14 }],
    ['olive oil', { serving_g: 14, calories_kcal: 120, protein_g: 0, carbs_g: 0, fat_g: 14 }],
    ['lard', { serving_g: 100, calories_kcal: 902, protein_g: 0, carbs_g: 0, fat_g: 100 }],
    ['whey', { serving_g: 31, calories_kcal: 120, protein_g: 24, carbs_g: 3, fat_g: 1.5 }],
    ['almonds', { serving_g: 28, calories_kcal: 164, protein_g: 6, carbs_g: 6, fat_g: 14 }],
    ['diet soda', { serving_g: 355, calories_kcal: 0, protein_g: 0, carbs_g: 0, fat_g: 0 }],
  ])('passes a real label: %s', (_name, n) => {
    expect(publishedNutritionFlags(n)).toEqual([])
  })

  it.each([
    ['kJ read as kcal (836 for a 200 kcal food)', { serving_g: 100, calories_kcal: 836, protein_g: 10, carbs_g: 30, fat_g: 4.9 }],
    ['a 1 g serving with 400 kcal', { serving_g: 1, calories_kcal: 400, protein_g: 10, carbs_g: 50, fat_g: 17.8 }],
    ['1,200 kcal per 100 g', { serving_g: 100, calories_kcal: 1200, protein_g: 0, carbs_g: 0, fat_g: 133 }],
    ['50 kcal for 20 g protein + 10 g fat', { serving_g: 60, calories_kcal: 50, protein_g: 20, carbs_g: 0, fat_g: 10 }],
  ])('rejects: %s', (_name, n) => {
    expect(publishedNutritionFlags(n)).not.toEqual([])
  })

  it('flags a zero or out-of-range serving and absurd calories', () => {
    expect(publishedNutritionFlags({ ...sane, serving_g: 0 })).toContain('grams_out_of_bounds')
    expect(publishedNutritionFlags({ serving_g: null, calories_kcal: 9000, protein_g: 0, carbs_g: 0, fat_g: 1000 })).toContain('item_kcal_out_of_bounds')
  })

  it('allows label rounding on small values (a 5 kcal item with macros printed as 0)', () => {
    expect(publishedNutritionFlags({ serving_g: 240, calories_kcal: 5, protein_g: 0, carbs_g: 1, fat_g: 0 })).toEqual([])
  })

  it('keeps only the plausible options of a web result', () => {
    const bad = { ...sane, label: 'kJ', calories_kcal: 418 }
    const good = { ...sane, label: 'ok' }
    expect(plausiblePublished([bad, good]).map((o) => o.label)).toEqual(['ok'])
  })
})
