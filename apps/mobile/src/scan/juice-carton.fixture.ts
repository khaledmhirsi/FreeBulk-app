/**
 * A 200 ml carton of Rawa Break Time Orange juice: what a scan reply and the
 * web-lookup reply are expected to look like for it. Both are hand-written to
 * the prompts' contracts, NOT captured from a live model: they test our
 * validation, arithmetic and auto-apply rules, not any provider's obedience.
 */
export const JUICE_SCAN_REPLY = {
  schema_version: '1.0.0',
  is_food: true,
  refusal_reason: null,
  items: [
    {
      name: 'Rawa Break Time Orange',
      brand: 'Rawa',
      canonical_food_key: 'orange juice',
      food_form: 'liquid',
      qualitative_size: 'small',
      weight_basis: 'as_served',
      model_gram_estimate: 250,
      identification_confidence: 0.9,
      portion_confidence: 0.9,
      uncertainty_reason: 'none',
      visible_reference_objects: [],
      container: null,
      cooking_method_cues: ['none_visible'],
      is_beverage: true,
      beverage_category: 'soda_juice_other',
      legible_label_text: null,
      pack_net_amount: 200,
      pack_net_unit: 'ml',
      stated_assumptions: [],
      clarifying_questions: [],
      fallback_macros_at_estimate: { calories_kcal: 115, protein_g: 1, carbs_g: 27, fat_g: 0, fiber_g: 0, sodium_mg: 5 },
    },
  ],
  meal_overall: { identification_confidence: 0.9, portion_confidence: 0.9, assumptions: [], clarifying_questions: [] },
}

export const JUICE_LOOKUP_REPLY = {
  found: true,
  source_url: 'https://rawa.qa/products/break-time-orange',
  question: 'Which one was it?',
  exact_index: 0,
  options: [
    {
      label: 'Rawa Break Time Orange',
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
      pack_amount: 200,
      pack_unit: 'ml',
    },
    {
      label: 'Rawa Break Time Mango',
      serving_g: null,
      serving_ml: 100,
      serving_desc: 'per 100 ml',
      calories_kcal: 60,
      protein_g: 0,
      carbs_g: 14.5,
      fat_g: 0,
      fiber_g: null,
      sodium_mg: null,
      sugar_g: 14,
      pack_amount: 200,
      pack_unit: 'ml',
    },
  ],
}
