import { useCallback, useEffect, useRef, useState } from 'react'
import { AppState } from 'react-native'
import { onLogChanged } from '../../data/events'
import { db, listSavedMeals, localDate, recentMeals, recentMealsForDay, sameAsYesterday, type MealSummary } from '../../data/repo'
import { loadToday, type TodayState } from '../../data/today'
import { latestWeightKgCore } from '../coach/options-core'
import { dayOf, loadGame } from '../game'
import { waterGoalMl } from '../home/water-core'
import { eatAgainRow, savedCard, type EatAgainSource } from './eat-again-core'
import { foodView, stripMealDays, type FoodView } from './food-day-core'

export interface FoodDay {
  date: string
  state: TodayState
  meals: MealSummary[]
  waterMl: number
  waterGoalMl: number
  creatine: { tracking: boolean; done: boolean }
  mealDays: Set<string>
  /** Up to 3 cards for this day (Task 6). The screen freezes them per visit. */
  eatAgain: EatAgainSource[]
  /** Any meal ever logged: Eat Again and Meal Score show only then. */
  everLogged: boolean
}

/** Every read the Food day needs, in one round, so the screen swaps once. */
export async function loadFoodDay(date: string, now = Date.now()): Promise<FoodDay> {
  const [state, meals, g, weightKg, savedMeals, recents, same] = await Promise.all([
    loadToday(date, now),
    recentMealsForDay(date),
    loadGame(now),
    db().then(latestWeightKgCore),
    listSavedMeals(),
    recentMeals(date),
    date === localDate(now) ? sameAsYesterday(now) : Promise.resolve(null),
  ])
  const fact = dayOf(g.history, date)
  return {
    date,
    state,
    meals,
    waterMl: Math.round(fact.water_ml),
    waterGoalMl: waterGoalMl({ weightKg, trainingDay: state.training.isTraining }),
    creatine: { tracking: g.creatineTracking, done: fact.habits.includes('creatine') },
    mealDays: stripMealDays(g.history.days, now),
    eatAgain: eatAgainRow(
      savedMeals.flatMap(savedCard),
      recents
        .filter((m) => m.mealId !== same?.mealId)
        .map((m) => ({
          kind: 'recent' as const,
          id: m.mealId,
          title: m.title,
          matchTitle: m.title,
          protein_g: m.protein_g,
          kcal: m.kcal,
          note: m.fromYesterday ? 'Yesterday' : m.count > 1 ? `${m.count} times lately` : 'Recent',
        })),
      same && {
        kind: 'same',
        id: same.mealId,
        title: 'Same as Yesterday',
        matchTitle: same.title,
        protein_g: same.protein_g,
        kcal: same.kcal,
        note: same.title,
      },
      state.prefs.savedMealsPinned,
    ),
    everLogged: [...g.history.days.values()].some((d) => d.meals > 0),
  }
}

/** The shown day stays until every read for the new one is done, then swaps at once. */
export function useFoodDay(date: string): { day: FoodDay | null; view: FoodView; retry: () => Promise<void> } {
  const [day, setDay] = useState<FoodDay | null>(null)
  const [failedDate, setFailedDate] = useState<string | null>(null)
  const seq = useRef(0)

  const refresh = useCallback(async () => {
    const mine = ++seq.current
    try {
      const next = await loadFoodDay(date)
      if (mine === seq.current) {
        setDay(next)
        setFailedDate(null)
      }
    } catch {
      if (mine === seq.current) setFailedDate(date)
    }
  }, [date])

  useEffect(() => {
    void refresh()
    const off = onLogChanged(() => void refresh())
    const sub = AppState.addEventListener('change', (s) => {
      if (s === 'active') void refresh()
    })
    return () => {
      off()
      sub.remove()
    }
  }, [refresh])

  const view = foodView({ shownDate: day?.date ?? null, wantedDate: date, failedDate })
  // The promise lets Try Again show it is working until the read settles (refresh never rejects).
  return { day, view, retry: refresh }
}
