import { describe, expect, it } from 'vitest'
import { nextUp, type NextUpInput } from '../features/coach/next-up-core'
import { nextLine } from './snapshot-core'

const perMeal = (line: string) => /about (\d+) g (?:at each|each|in it)/.exec(line)?.[1] ?? null

// The day from the report: Summary said "about 45 g at each meal", the widget "about 50 g at each of 3 meals".
const target = { kcal: 3000, protein_g: 180, carbs_g: 350, fat_g: 80 }
const day = (proteinLeft: number, bodyWeightKg: number | null, hour = 9) => ({
  remaining: { kcal: 2400, protein_g: proteinLeft, carbs_g: 300, fat_g: 60 },
  target,
  hour,
  usualSlots: ['breakfast', 'lunch', 'dinner'],
  loggedSlotsToday: [] as string[],
  bodyWeightKg,
})

describe('Summary and the widget quote the same per-meal protein for the same day', () => {
  const cases: [number, number | null][] = [[150, 82], [150, null], [100, 82], [120, 70], [60, 82]]
  for (const [left, weight] of cases) {
    it(`${left} g left, ${weight ?? 'no'} kg`, () => {
      const d = day(left, weight)
      const coach: NextUpInput = { ...d, goal: 'gain', candidates: [] }
      const sentence = nextUp(coach).sentence
      const widget = nextLine({ goalType: 'gain', ...d })
      const w = perMeal(widget)
      if (w != null) expect(perMeal(sentence)).toBe(w)
    })
  }
  it('the reported day: 82 kg, 150 g left over 3 meals', () => {
    const d = day(150, 82)
    expect(perMeal(nextUp({ ...d, goal: 'gain', candidates: [] }).sentence)).toBe('45')
    expect(perMeal(nextLine({ goalType: 'gain', ...d }))).toBe('45')
  })
  it('gives the count, not a figure, when the coach\'s per-meal floor is above an even split', () => {
    // 60 g over 3 meals is 20 g each; the coach still says 45 (a quarter of 180), and "60 g to go, about 45 g at each of 3 meals" does not add up.
    expect(nextLine({ goalType: 'gain', ...day(60, 82) })).toBe('60 g protein to go, 3 meals left today')
  })
})
