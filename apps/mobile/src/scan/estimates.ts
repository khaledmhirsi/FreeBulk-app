import { db } from '../data/repo'
import { estimatesForDayCore, itemTrustForMealCore } from './estimates-core'

/** For Home's "includes N estimates" line. Refresh it on `onLogChanged`, like the day total. */
export async function estimatesForDay(date: string): Promise<number> {
  return estimatesForDayCore(await db(), date)
}

/** For the meal screen: why each item counts toward that line. */
export async function itemTrustForMeal(mealId: number) {
  return itemTrustForMealCore(await db(), mealId)
}
