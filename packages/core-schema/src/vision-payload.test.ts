import { describe, expect, it } from 'vitest'
import { ItemZ, VISION_WIRE_SCHEMA } from './index.js'

const item = {
  name: 'Chicken breast',
  brand: null,
  canonical_food_key: 'chicken breast, cooked',
  food_form: 'flat',
  qualitative_size: 'medium',
  weight_basis: 'cooked',
  model_gram_estimate: 200,
  identification_confidence: 0.9,
  portion_confidence: 0.95,
  uncertainty_reason: 'none',
  visible_reference_objects: [],
  container: null,
  cooking_method_cues: ['none_visible'],
  is_beverage: false,
  beverage_category: null,
  legible_label_text: null,
  stated_assumptions: [],
  clarifying_questions: [],
  fallback_macros_at_estimate: { calories_kcal: 330, protein_g: 62, carbs_g: 0, fat_g: 7, fiber_g: 0, sodium_mg: 150 },
}

describe('stated_amount', () => {
  it('accepts an amount the user stated, in each supported unit', () => {
    for (const unit of ['g', 'ml', 'count', 'cup', 'tbsp', 'tsp', 'can', 'scoop', 'handful']) {
      expect(ItemZ.safeParse({ ...item, stated_amount: { value: 2, unit } }).success).toBe(true)
    }
  })

  it('still accepts a payload from before the field existed, and an explicit null', () => {
    expect(ItemZ.safeParse(item).success).toBe(true)
    expect(ItemZ.safeParse({ ...item, stated_amount: null }).success).toBe(true)
  })

  it('rejects a unit the gram engine cannot convert', () => {
    expect(ItemZ.safeParse({ ...item, stated_amount: { value: 1, unit: 'bowl' } }).success).toBe(false)
  })

  it('does not fail the whole meal over an absurd value: the gram engine handles it', () => {
    expect(ItemZ.safeParse({ ...item, stated_amount: { value: -5, unit: 'g' } }).success).toBe(true)
  })

  it('is in the wire schema every provider is asked to fill', () => {
    const props = (VISION_WIRE_SCHEMA as any).properties.items.items.properties
    expect(JSON.stringify(props.stated_amount)).toContain('"tbsp"')
  })
})

describe('the pack amount', () => {
  it('an item without pack fields still validates', () => {
    expect(ItemZ.safeParse(item).success).toBe(true)
    expect(ItemZ.safeParse({ ...item, pack_net_amount: null, pack_net_unit: null }).success).toBe(true)
  })

  it('pack_net_unit accepts only g or ml', () => {
    expect(ItemZ.safeParse({ ...item, pack_net_amount: 200, pack_net_unit: 'ml' }).success).toBe(true)
    expect(ItemZ.safeParse({ ...item, pack_net_amount: 200, pack_net_unit: 'g' }).success).toBe(true)
    expect(ItemZ.safeParse({ ...item, pack_net_amount: 1, pack_net_unit: 'l' }).success).toBe(false)
  })
})

describe('printed_panel', () => {
  const PANEL = {
    product_name: null, serving_desc: 'per 100 ml', serving_g: null, serving_ml: 100,
    servings_per_container: null, pack_net_amount: null, pack_net_unit: null,
    per_serving: { calories_kcal: 96, protein_g: 9, carbs_g: 10, fat_g: 2.2, fiber_g: null, sugar_g: null, sodium_mg: null },
  }

  it('accepts a panel, null, and a reply from before the field existed', () => {
    expect(ItemZ.parse({ ...item, printed_panel: PANEL }).printed_panel?.per_serving.calories_kcal).toBe(96)
    expect(ItemZ.parse({ ...item, printed_panel: null }).printed_panel).toBeNull()
    expect(ItemZ.safeParse(item).success).toBe(true)
  })

  it('a broken panel becomes null instead of failing the item', () => {
    expect(ItemZ.parse({ ...item, printed_panel: { per_serving: 'x' } }).printed_panel).toBeNull()
  })

  it('the wire schema describes the panel', () => {
    const props = (VISION_WIRE_SCHEMA as any).properties.items.items.properties
    expect(JSON.stringify(props.printed_panel)).toContain('"calories_kcal"')
  })
})
