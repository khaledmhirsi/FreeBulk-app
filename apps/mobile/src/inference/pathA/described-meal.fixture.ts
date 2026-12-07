/**
 * What a provider is expected to return for the described meal
 * "200 g chicken breast, a cup of cooked rice, a tablespoon of olive oil,
 * 2 eggs and some broccoli". Hand-written to the prompt's contract, NOT
 * captured from a live model: it tests our validation and pipeline, not any
 * provider's obedience.
 */
const base = {
  brand: null,
  weight_basis: 'as_served',
  identification_confidence: 0.8,
  uncertainty_reason: 'none',
  visible_reference_objects: [],
  container: null,
  cooking_method_cues: ['none_visible'],
  is_beverage: false,
  beverage_category: null,
  legible_label_text: null,
  stated_assumptions: [],
  clarifying_questions: [],
}

export const DESCRIBED_MEAL_FIXTURE = {
  schema_version: '1.0.0',
  is_food: true,
  refusal_reason: null,
  items: [
    {
      ...base,
      name: 'Chicken breast',
      canonical_food_key: 'chicken breast, grilled',
      food_form: 'flat',
      qualitative_size: 'medium',
      // Deliberately wrong: a stated weight must win over this.
      model_gram_estimate: 140,
      stated_amount: { value: 200, unit: 'g' },
      portion_confidence: 0.95,
      fallback_macros_at_estimate: { calories_kcal: 330, protein_g: 62, carbs_g: 0, fat_g: 7, fiber_g: 0, sodium_mg: 150 },
    },
    {
      ...base,
      name: 'Cooked white rice',
      canonical_food_key: 'rice, white, long-grain, regular, enriched, cooked',
      food_form: 'piled',
      qualitative_size: 'medium',
      model_gram_estimate: 240,
      stated_amount: { value: 1, unit: 'cup' },
      portion_confidence: 0.9,
      fallback_macros_at_estimate: { calories_kcal: 205, protein_g: 4, carbs_g: 45, fat_g: 0.4, fiber_g: 0.6, sodium_mg: 2 },
    },
    {
      ...base,
      name: 'Olive oil',
      canonical_food_key: 'olive oil',
      food_form: 'liquid',
      qualitative_size: 'small',
      model_gram_estimate: 20,
      stated_amount: { value: 1, unit: 'tbsp' },
      portion_confidence: 0.9,
      fallback_macros_at_estimate: { calories_kcal: 119, protein_g: 0, carbs_g: 0, fat_g: 13.5, fiber_g: 0, sodium_mg: 0 },
    },
    {
      ...base,
      name: 'Eggs',
      canonical_food_key: 'egg, whole, raw, fresh',
      food_form: 'discrete',
      qualitative_size: 'count:2',
      model_gram_estimate: 100,
      stated_amount: { value: 2, unit: 'count' },
      portion_confidence: 0.9,
      fallback_macros_at_estimate: { calories_kcal: 143, protein_g: 12.6, carbs_g: 0.7, fat_g: 9.5, fiber_g: 0, sodium_mg: 142 },
    },
    {
      ...base,
      name: 'Broccoli',
      canonical_food_key: 'broccoli, raw',
      food_form: 'piled',
      qualitative_size: 'medium',
      model_gram_estimate: 90,
      // "some broccoli": nothing was stated, so the portion ladder decides.
      stated_amount: null,
      portion_confidence: 0.4,
      fallback_macros_at_estimate: { calories_kcal: 37, protein_g: 2.5, carbs_g: 6, fat_g: 0.3, fiber_g: 2.3, sodium_mg: 30 },
    },
  ],
  meal_overall: {
    identification_confidence: 0.8,
    portion_confidence: 0.4,
    assumptions: [],
    clarifying_questions: [],
  },
}
