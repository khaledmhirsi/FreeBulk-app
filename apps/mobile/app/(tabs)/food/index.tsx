import { useFocusEffect } from 'expo-router'
import { useCallback, useRef } from 'react'
import { Platform, StyleSheet, View } from 'react-native'
import { weekdayName } from '../../../src/data/date-utils'
import { DaySummary, EatAgain, FoodError, FoodSkeleton, MealsSection, useFoodDay, type FoodDay } from '../../../src/features/core'
import type { EatAgainSource } from '../../../src/features/core/eat-again-core'
import { keepPerVisit, nextVisit } from '../../../src/features/core/food-day-core'
import { CreatineRow } from '../../../src/features/game'
import { DayScreen, HealthScoreCard } from '../../../src/features/home'
import { useLastTab } from '../../../src/hooks/last-tab'
import { useSelectedDay } from '../../../src/hooks/useSelectedDay'
import { useTheme } from '../../../src/theme/ThemeProvider'
import { layout } from '../../../src/theme/tokens'
import { AddMenu } from '../../../src/ui/AddMenu'
import { Button } from '../../../src/ui/Button'
import { MealActionsHost } from '../../../src/ui/MealActions'
import { tabTitle } from '../../../src/ui/tab-title-core'
import { TabTitleRow } from '../../../src/ui/TabTitleRow'
import { clearUndo, UndoBar } from '../../../src/ui/UndoBar'

const IOS = Platform.OS === 'ios'

type Kept = { eatAgain: EatAgainSource[]; everLogged: boolean }

/**
 * Food: what was eaten and drunk on the selected day (the same day Home shows), under the pinned
 * title row and week strip. The same blocks in the same order on every day, so switching days
 * changes numbers and meal rows, never the layout:
 *
 *   The day summary: protein, calories and water, with the creatine tick under it when it is on
 *   Eat Again: up to three cards, once anything has ever been logged
 *   The day's meals: Breakfast, Lunch, Dinner, Snacks
 *   Meal Score, when it is switched on in Profile
 *
 * A day with nothing logged is an invitation, in a neutral colour: never "missed", never red.
 */
export default function Food() {
  const theme = useTheme()
  const day = useSelectedDay()
  const food = useFoodDay(day.date)
  const isToday = day.offset === 0

  // A visit starts when Food is reached from another tab; back from the camera or a meal is the same
  // visit, so what was logged there never adds or moves a card (see keepPerVisit).
  const tab = useLastTab()
  const visit = useRef<{ tab: string | null; n: number }>({ tab: null, n: 0 })
  if (tab !== visit.current.tab) visit.current = { tab, n: nextVisit(visit.current.tab, tab, visit.current.n) }
  const kept = useRef<{ key: string; value: Kept } | null>(null)
  if (food.day) kept.current = keepPerVisit(kept.current, `${visit.current.n}:${food.day.date}`, { eatAgain: food.day.eatAgain, everLogged: food.day.everLogged })
  // Leaving the page, for a tab or a screen on top, clears its toast.
  useFocusEffect(useCallback(() => clearUndo, []))

  const title = (
    <TabTitleRow
      title={tabTitle('Food', day.date, day.today)}
      trailing={
        <>
          {isToday ? null : <Button title="Today" variant="secondary" size="small" onPress={() => day.select(0)} />}
          <AddMenu inTitleRow />
        </>
      }
    />
  )

  return (
    <>
      <DayScreen
        day={day}
        title={title}
        {...(food.day ? { marked: food.day.mealDays } : {})}
        markColor={theme.nutrition}
        markedLabel="meal logged"
      >
        {food.view === 'error' ? (
          <FoodError day={isToday ? 'today' : weekdayName(day.date)} onRetry={food.retry} />
        ) : food.view === 'day' && food.day && kept.current ? (
          <FoodBody day={food.day} kept={kept.current.value} />
        ) : (
          <FoodSkeleton />
        )}
      </DayScreen>
      {/* Android's "+" is the FAB; on iOS it sits in the title row. After the page, so it paints above it. */}
      {IOS ? null : <AddMenu />}
      <MealActionsHost />
      <UndoBar aboveTabBar />
    </>
  )
}

function FoodBody({ day, kept }: { day: FoodDay; kept: Kept }) {
  const { state, date, creatine } = day
  const { isToday } = state
  return (
    <>
      <View style={styles.stack}>
        <DaySummary state={state} date={date} waterGoalMl={day.waterGoalMl} />
        {creatine.tracking ? <CreatineRow date={date} done={creatine.done} isToday={isToday} /> : null}
      </View>
      {kept.everLogged && kept.eatAgain.length > 0 ? <EatAgain cards={kept.eatAgain} meals={day.meals} date={date} isToday={isToday} /> : null}
      <MealsSection meals={day.meals} isToday={isToday} />
      {state.prefs.healthScoreVisible && kept.everLogged ? (
        <View style={styles.lower}>
          <HealthScoreCard state={state} />
        </View>
      ) : null}
    </>
  )
}

const styles = StyleSheet.create({
  stack: { gap: layout.cardGap },
  lower: { marginTop: layout.sectionGap },
})
