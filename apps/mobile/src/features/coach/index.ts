/** Coach lane: "what should I eat next to hit my numbers?" Offline, deterministic, from real data. */
export { useCoach } from './useCoach'
export { PinButton } from './PinButton'
export { addsText, closesText, portionText } from './format'
export {
  fastMealOptions,
  loadCoach,
  loadStapleMeals,
  logOption,
  saveOption,
  togglePinnedFastMeal,
  undoLog,
  type CoachState,
} from './coach'
export {
  EATING_OUT_BAND_HALF_PCT,
  eatingOutSource,
  FAST_MEALS,
  HOME_BAND_HALF_PCT,
  resolveFastMeals,
  type FastMeal,
  type FastMealPlace,
  type FastMealTag,
  type ResolvedFastMeal,
} from './fast-meals'
export {
  estimateMealsLeft,
  nextUp,
  rankCandidates,
  PORTION_STEPS,
  type Candidate,
  type Macros,
  type NextUp,
  type NextUpInput,
  type Suggestion,
} from './next-up-core'
export type { MealOption } from './options-core'
export {
  amountText,
  stapleList,
  staplesText,
  STAPLE_DAYS,
  STAPLE_MEALS_PER_DAY,
  type StapleSection,
} from './staples-core'
