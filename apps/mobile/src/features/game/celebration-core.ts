import { proteinReached } from '@nutai/goals'

/** True once per day, on the log that carries today's protein across the target. */
export function shouldCelebrate(i: {
  date: string
  isToday: boolean
  proteinBefore: number
  proteinAfter: number
  target: number | null
  celebratedOn: string
}): boolean {
  if (!i.isToday || i.target == null || i.celebratedOn === i.date) return false
  return !proteinReached(i.proteinBefore, i.target) && proteinReached(i.proteinAfter, i.target)
}

export const celebrationLine = (streak: number): string =>
  streak > 1 ? `Protein hit. ${streak} days in a row.` : 'Protein hit.'
