import { proteinReached } from '@nutai/goals'
import type { DayFact } from './progress-core'

/**
 * Daily quests. Pure TypeScript, no React Native imports.
 *
 * Three small quests a day, picked from the date and the goal so the same day
 * always shows the same three, and completion is read from the day's log: there
 * is nothing to tick and nothing stored, so a quest can never disagree with the
 * diary. None of them is "stay under" anything: hitting a calorie number is
 * never a condition for showing up.
 */

export type QuestId =
  | 'first-meal'
  | 'protein-30'
  | 'protein-target'
  | 'weigh-in'
  | 'creatine'
  | 'three-meals'

export interface Quest {
  id: QuestId
  title: string
  /** Progress in words, e.g. "22 of 30 g". */
  detail: string
  /** 0 to 1. */
  progress: number
  done: boolean
}

export interface QuestContext {
  /** The user opted in to the creatine habit. */
  creatine: boolean
  /** A weigh-in in the previous 6 days: the weigh-in quest shows at most weekly. */
  weighedRecently: boolean
}

export const MEAL_PROTEIN_G = 30

/** Days since 1970-01-01 for a local YYYY-MM-DD: date arithmetic with no timezone in it. */
export function dayNumber(date: string): number {
  const [y, m, d] = date.split('-').map(Number)
  return Math.round(Date.UTC(y!, m! - 1, d!) / 86_400_000)
}

/** Whole grams, the way every screen shows them: 149.6 g of 150 g reads as reached, so it is. */
export function proteinTargetReached(day: DayFact): boolean {
  return day.proteinTarget_g != null && proteinReached(day.protein_g, day.proteinTarget_g)
}

function count(title: string, have: number, need: number, unit: string): Omit<Quest, 'id'> {
  const h = Math.max(0, Math.round(have))
  return { title, detail: `${Math.min(h, need)} of ${need}${unit}`, progress: Math.min(1, h / need), done: h >= need }
}

function flag(title: string, done: boolean, hint: string): Omit<Quest, 'id'> {
  return { title, detail: done ? 'Done' : hint, progress: done ? 1 : 0, done }
}

const BUILD: Record<QuestId, (d: DayFact) => Omit<Quest, 'id'>> = {
  'first-meal': (d) => flag('Log your first meal', d.meals >= 1, 'Any meal counts'),
  'protein-30': (d) => count(`Reach ${MEAL_PROTEIN_G} g protein in one meal`, d.maxMealProtein_g, MEAL_PROTEIN_G, ' g'),
  'protein-target': (d) => {
    const need = Math.round(d.proteinTarget_g ?? 0)
    return { ...count('Reach your protein target', d.protein_g, need, ' g'), done: proteinTargetReached(d) }
  },
  'weigh-in': (d) => flag('Weigh in', d.weighed, 'Feeds your weekly trend'),
  creatine: (d) => flag('Take your creatine', d.habits.includes('creatine'), 'One tap'),
  'three-meals': (d) => count('Log 3 meals', d.meals, 3, ''),
}

/**
 * Rotation order. A gain goal leads with eating enough; the others lead with the single-meal protein win.
 * Every quest here can still be done at any hour, so a day's three never change as the clock moves.
 */
const POOL_GAIN: readonly QuestId[] = ['protein-target', 'three-meals', 'protein-30', 'weigh-in', 'creatine']
const POOL_OTHER: readonly QuestId[] = ['protein-30', 'protein-target', 'weigh-in', 'creatine', 'three-meals']

export const QUESTS_PER_DAY = 3

/**
 * Today's three: "Log your first meal" always (the smallest possible step), then
 * the next two eligible quests from the goal's pool, starting at a point that
 * moves one place each day.
 */
export function dailyQuests(day: DayFact, ctx: QuestContext): Quest[] {
  const eligible: Record<QuestId, boolean> = {
    'first-meal': true,
    'protein-30': true,
    'protein-target': day.proteinTarget_g != null && day.proteinTarget_g > 0,
    'weigh-in': !ctx.weighedRecently,
    creatine: ctx.creatine,
    'three-meals': true,
  }
  const pool = day.goalType === 'gain' ? POOL_GAIN : POOL_OTHER
  const start = dayNumber(day.date) % pool.length
  const ids: QuestId[] = ['first-meal']
  for (let i = 0; i < pool.length && ids.length < QUESTS_PER_DAY; i++) {
    const id = pool[(start + i) % pool.length]!
    if (eligible[id]) ids.push(id)
  }
  return ids.map((id) => ({ id, ...BUILD[id](day) }))
}

export function allQuestsDone(quests: readonly Quest[]): boolean {
  return quests.length > 0 && quests.every((q) => q.done)
}

export const WEEKLY_QUEST_DAYS = 5

export interface WeeklyQuest {
  title: string
  count: number
  goal: number
  done: boolean
}

/** Monday to Sunday. Any log makes a day count. */
export function weeklyQuest(activeDaysThisWeek: number): WeeklyQuest {
  return {
    title: `Log ${WEEKLY_QUEST_DAYS} days this week`,
    count: Math.min(activeDaysThisWeek, WEEKLY_QUEST_DAYS),
    goal: WEEKLY_QUEST_DAYS,
    done: activeDaysThisWeek >= WEEKLY_QUEST_DAYS,
  }
}
