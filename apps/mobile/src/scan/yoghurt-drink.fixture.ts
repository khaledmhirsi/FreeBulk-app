/**
 * A 360 ml Almarai protein yoghurt drink: the front of the pack and its printed table in one
 * scan reply. Hand-written to the prompt's contract, NOT captured from a live model: it tests
 * our validation, arithmetic and panel rules, not any provider's obedience.
 */
export const YOGHURT_SCAN_REPLY = {
  schema_version: '1.0.0',
  is_food: true,
  refusal_reason: null,
  items: [
    {
      name: 'Protein yoghurt drink',
      brand: 'Almarai',
      canonical_food_key: 'yogurt drink',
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
      beverage_category: 'milk_or_dairy_drink',
      legible_label_text: null,
      pack_net_amount: 360,
      pack_net_unit: 'ml',
      stated_assumptions: [],
      clarifying_questions: [],
      fallback_macros_at_estimate: { calories_kcal: 60, protein_g: 5, carbs_g: 6, fat_g: 2, fiber_g: null, sodium_mg: null },
      printed_panel: {
        product_name: null,
        serving_desc: 'per 100 ml',
        serving_g: null,
        serving_ml: 100,
        servings_per_container: null,
        pack_net_amount: null,
        pack_net_unit: null,
        per_serving: { calories_kcal: 96, protein_g: 9, carbs_g: 10, fat_g: 2.2, fiber_g: null, sugar_g: null, sodium_mg: null },
      },
    },
  ],
  meal_overall: { identification_confidence: 0.9, portion_confidence: 0.9, assumptions: [], clarifying_questions: [] },
}
