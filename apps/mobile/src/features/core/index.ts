/**
 * core-loop lane: the logging pieces Home is composed from. Each section loads
 * its own data and refreshes on `onLogChanged`. EatAgain reports through
 * `showUndo`, so the screen that hosts it
 * must render `<UndoBar aboveTabBar />` (src/ui/UndoBar).
 */
export { DaySummary } from './DaySummary'
export { EatAgain } from './EatAgain'
export { FoodError, FoodSkeleton } from './FoodPlaceholders'
export { useFoodDay, type FoodDay } from './food-day'
export { MacroChips } from './MacroChips'
export { MealHeader } from './MealHeader'
export { MealsSection } from './MealsSection'
export { SectionTitle } from './SectionTitle'
export { useLogData } from './useLogData'
