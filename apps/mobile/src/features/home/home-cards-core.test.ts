import { describe, expect, it } from 'vitest'
import { homeCards } from './home-cards-core'

const base = {
  isToday: true,
  meals: 3,
  kcal: 1840,
  kcalTarget: 2300 as number | null,
  waterMl: 1000,
  waterGoalMl: 2500,
  sleepMinutes: 450 as number | null | undefined,
  workout: { value: 'Push', spoken: 'Push' },
  isTraining: true,
  workoutInProgress: false,
}

const card = (key: string, i = base) => homeCards(i).find((c) => c.key === key)!

describe('homeCards', () => {
  it('returns the four areas in order', () => {
    expect(homeCards(base).map((c) => [c.key, c.area])).toEqual([
      ['food', 'food'],
      ['water', 'water'],
      ['sleep', 'sleep'],
      ['training', 'training'],
    ])
  })

  it('shows meals logged and calories eaten against the day’s target', () => {
    expect(card('food')).toMatchObject({ value: '3 meals', label: '1,840 kcal eaten', progress: 0.8, action: null })
    expect(card('food', { ...base, meals: 1 }).value).toBe('1 meal')
    expect(card('food', { ...base, meals: 0, kcal: 0 })).toMatchObject({ value: 'No meals', label: '0 kcal eaten' })
    expect(card('food', { ...base, kcalTarget: null }).progress).toBeUndefined()
    expect(card('food').spoken).toBe('Food: 3 meals, 1,840 kilocalories eaten')
  })

  it('shows water in litres with a glass to add today only', () => {
    expect(card('water')).toMatchObject({ value: '1.0 L', progress: 0.4, action: 'glass' })
    expect(card('water', { ...base, isToday: false }).action).toBeNull()
  })

  it('invites a sleep log today when there is none', () => {
    expect(card('sleep', { ...base, sleepMinutes: null })).toMatchObject({ value: 'Not set', action: 'sleep' })
    expect(card('sleep', { ...base, sleepMinutes: null, isToday: false }).action).toBeNull()
    expect(card('sleep')).toMatchObject({ value: '7 h 30', action: null })
  })

  it('shows a blank sleep card with no action until the night is read', () => {
    expect(card('sleep', { ...base, sleepMinutes: undefined })).toMatchObject({ value: '', action: null })
  })

  it('speaks sleep in hours and minutes', () => {
    expect(card('sleep').spoken).toBe('Sleep: 7 hours 30 minutes')
    expect(card('sleep', { ...base, sleepMinutes: 480 }).spoken).toBe('Sleep: 8 hours')
    expect(card('sleep', { ...base, sleepMinutes: 60 }).spoken).toBe('Sleep: 1 hour')
    expect(card('sleep', { ...base, sleepMinutes: 45 }).spoken).toBe('Sleep: 45 minutes')
    expect(card('sleep', { ...base, sleepMinutes: null }).spoken).toBe('Sleep: not set')
  })

  it('speaks water in litres and the workout in full', () => {
    expect(card('water').spoken).toBe('Water: 1.0 of 2.5 litres')
    expect(card('training', { ...base, workout: { value: 'Weight', spoken: 'Weight Lifting, 60 min' } }).spoken).toBe('Workout: Weight Lifting, 60 min')
  })

  it('shows the workout, with a start action only on a training day today', () => {
    expect(card('training')).toMatchObject({ value: 'Push', action: 'start' })
    expect(card('training', { ...base, isTraining: false }).action).toBeNull()
    expect(card('training', { ...base, isToday: false }).action).toBeNull()
  })
  it('offers to resume, not start, while a workout is in progress', () => {
    expect(card('training', { ...base, workoutInProgress: true }).action).toBe('resume')
    expect(card('training', { ...base, workoutInProgress: true, isToday: false }).action).toBeNull()
  })

  it('clamps progress to 0..1', () => {
    const over = homeCards({ ...base, kcal: 5000, waterMl: 4000 })
    expect(over.find((c) => c.key === 'food')!.progress).toBe(1)
    expect(over.find((c) => c.key === 'water')!.progress).toBe(1)
    expect(card('water', { ...base, waterMl: -50 }).progress).toBe(0)
    expect(card('water', { ...base, waterGoalMl: 0 }).progress).toBe(0)
  })
})
