/** Training lane: training-day awareness, lifter progress cards, goal-aware copy. */
export { useTrainingDay } from './useTrainingDay'
export { PaceCoachCard, ProteinConsistencyCard, bandText } from './LifterProgress'
export { ProteinPresetPicker } from './ProteinPresetPicker'
export { calorieCaption, type GoalCaption } from './goal-copy'
export {
  TRAINING_KEYS,
  TRAINING_DAY_SHIFT_KCAL,
  trainingDayCore,
  trainingDayKey,
  trainingDayTargets,
  resolveTrainingDay,
  type TrainingDay,
  type TrainingSource,
} from './training-core'
export { dayHistoryCore, proteinConsistency, calorieWeek, type HistoryDay } from './progress-core'
