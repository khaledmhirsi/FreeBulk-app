import { describe, expect, it } from 'vitest'
import type { MealSummary } from '../../data/repo'
import { eatAgainCards, eatAgainLine, eatAgainRow, savedCard, undoableIds, type EatAgainSource } from './eat-again-core'

const saved = (id: number, title: string): EatAgainSource => ({ kind: 'saved', id, title, matchTitle: title, protein_g: 40, kcal: 500, note: 'Saved' })
const recent = (id: number, title: string): EatAgainSource => ({ kind: 'recent', id, title, matchTitle: title, protein_g: 30, kcal: 400, note: 'Recent' })

describe('eatAgainCards', () => {
  it('puts saved meals first when they are pinned, recents first when not', () => {
    const s = [saved(1, 'Shake')]
    const r = [recent(9, 'Wrap')]
    expect(eatAgainCards(s, r, true).map((c) => c.title)).toEqual(['Shake', 'Wrap'])
    expect(eatAgainCards(s, r, false).map((c) => c.title)).toEqual(['Wrap', 'Shake'])
  })
  it('keeps the saved card when a recent has the same title, ignoring case and spaces, whichever leads', () => {
    for (const savedFirst of [true, false]) {
      const cards = eatAgainCards([saved(1, 'Chicken Wrap')], [recent(9, ' chicken wrap'), recent(10, 'Rice')], savedFirst)
      expect(cards.map((c) => `${c.kind}:${c.id}`).sort()).toEqual(['recent:10', 'saved:1'])
    }
  })
  it('leaves room for saved meals when recents lead', () => {
    const r = Array.from({ length: 9 }, (_, i) => recent(i, `Meal ${i}`))
    const cards = eatAgainCards([saved(100, 'Shake'), saved(101, 'Oats')], r, false)
    expect(cards.length).toBeLessThanOrEqual(10)
    expect(cards.filter((c) => c.kind === 'saved').map((c) => c.id)).toEqual([100, 101])
    expect(cards[0]?.kind).toBe('recent')
  })
  it('shows at most ten', () => {
    const r = Array.from({ length: 14 }, (_, i) => recent(i, `Meal ${i}`))
    expect(eatAgainCards([], r, true)).toHaveLength(10)
  })
})

describe('savedCard', () => {
  const record = (itemsJson: string) => ({ id: 7, name: 'Shake', itemsJson, useCount: 0, lastUsedAt: null, createdAt: 0 })
  it('drops a saved meal whose rows are malformed instead of throwing', () => {
    expect(savedCard(record(JSON.stringify([{}, { grams: 100 }, null])))).toEqual([])
    expect(savedCard(record('not json'))).toEqual([])
    expect(savedCard(record('[]'))).toEqual([])
  })
  it('sums a well-formed saved meal', () => {
    const row = { displayName: 'Shake', grams: 200, nutrientSnapshot: { kcal: 100, protein_g: 10, carbs_g: 5, fat_g: 2 } }
    expect(savedCard(record(JSON.stringify([row])))).toEqual([{ kind: 'saved', id: 7, title: 'Shake', matchTitle: 'Shake', protein_g: 20, kcal: 200, note: 'Saved' }])
  })
  it('names the logged meal by its rows, biggest first', () => {
    const rows = [
      { displayName: 'Banana', grams: 100, nutrientSnapshot: { kcal: 105, protein_g: 1, carbs_g: 27, fat_g: 0 } },
      { displayName: 'Whey', grams: 100, nutrientSnapshot: { kcal: 120, protein_g: 24, carbs_g: 3, fat_g: 1 } },
    ]
    expect(savedCard(record(JSON.stringify(rows)))[0]?.matchTitle).toBe('Whey and Banana')
  })
})

describe('eatAgainRow', () => {
  const same: EatAgainSource = { kind: 'same', id: 5, title: 'Same as Yesterday', matchTitle: 'Eggs', protein_g: 20, kcal: 300, note: 'Eggs' }
  const rs = ['A', 'B', 'C'].map((t, i) => recent(i, t))
  it('puts Same as Yesterday second', () => {
    expect(eatAgainRow([], rs, same, false).map((c) => c.title)).toEqual(['A', 'Same as Yesterday', 'B'])
    expect(eatAgainRow([], [], same, false).map((c) => c.title)).toEqual(['Same as Yesterday'])
  })
  it('is the first three cards without it, and honours max', () => {
    expect(eatAgainRow([], rs, null, false).map((c) => c.title)).toEqual(['A', 'B', 'C'])
    expect(eatAgainRow([], rs, same, false, 2)).toHaveLength(2)
  })
})

describe('eatAgainLine', () => {
  const meal = (id: number, slot: string, title: string | null, analysisStatus = 'logged'): MealSummary => ({
    id, loggedAt: 0, localDate: '2026-12-07', mealSlot: slot, photoUri: null, analysisStatus, engineId: null, calories: 400, protein_g: 30, itemCount: 1, title,
  })
  const card = recent(9, 'Chicken rice bowl')
  it('confirms where it went, with Undo while it is still there', () => {
    const logged = { slot: 'dinner' as const, mealIds: [41] }
    expect(eatAgainLine(card, logged, [meal(41, 'dinner', 'x')], null)).toEqual({ text: 'Logged to Dinner', undo: true })
    expect(eatAgainLine(card, logged, [meal(41, 'dinner', 'x')], 'Monday')).toEqual({ text: 'Logged to Dinner, Monday', undo: true })
  })
  it('says where it is once the meal moved', () => {
    expect(eatAgainLine(card, { slot: 'dinner', mealIds: [41] }, [meal(41, 'lunch', 'x')], null)).toEqual({ text: 'In Lunch', undo: false })
  })
  it('says where a matching meal already sits, never for an open draft', () => {
    expect(eatAgainLine(card, null, [meal(2, 'breakfast', ' chicken rice bowl')], null)).toEqual({ text: 'In Breakfast', undo: false })
    expect(eatAgainLine(card, null, [meal(2, 'breakfast', ' chicken rice bowl', 'analyzing')], null)).toBeNull()
  })
  it('shows the items on the same card', () => {
    const same: EatAgainSource = { kind: 'same', id: 5, title: 'Same as Yesterday', matchTitle: 'Eggs', protein_g: 20, kcal: 300, note: 'Eggs' }
    expect(eatAgainLine(same, null, [], null)).toEqual({ text: 'Eggs', undo: false })
  })
})

describe('undoableIds', () => {
  const m = (id: number, slot: string) => ({ id, mealSlot: slot, loggedAt: 0 }) as MealSummary
  it('leaves out a meal that moved to another slot', () => {
    expect(undoableIds({ slot: 'dinner', mealIds: [41, 42] }, [m(41, 'dinner'), m(42, 'lunch')])).toEqual([41])
  })
  it('keeps a meal the day read does not list yet', () => {
    expect(undoableIds({ slot: 'dinner', mealIds: [41] }, [])).toEqual([41])
  })
})
