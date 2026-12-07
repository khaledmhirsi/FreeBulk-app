/**
 * The example chips on the Describe Meal screen: meals a lifter actually eats,
 * written the way the offline match reads best. An example the app offers must
 * always work, so describe-golden.test.ts runs every one of them offline
 * against the real corpus and fails on any row left unmatched or unweighed.
 */
export const DESCRIBE_EXAMPLES = [
  '200 g chicken breast, 1 cup cooked rice, 1 tbsp olive oil',
  '3 eggs, 2 slices of toast, 1 banana',
  '50 g oats, 300 ml whole milk, 1 tbsp peanut butter',
] as const
