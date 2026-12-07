import { describe, expect, it } from 'vitest'
import { displayWorkoutName, workoutName } from './workout-name'

describe('workoutName', () => {
  it('joins a Title Case name and its details with commas, with no dash', () => {
    expect(workoutName('Weight Lifting', 'Medium', '60 min')).toBe('Weight Lifting, Medium, 60 min')
    expect(workoutName('Run', 'High', '15 min')).toBe('Run, High, 15 min')
  })
  it('puts a described label in Title Case', () => {
    expect(workoutName('Leg strength training', '35 min')).toBe('Leg Strength Training, 35 min')
    expect(workoutName('yoga')).toBe('Yoga')
  })
  it('takes a dash out of a described label', () => {
    expect(workoutName('HIIT — intervals', '20 min')).toBe('HIIT, Intervals, 20 min')
  })
})

describe('displayWorkoutName', () => {
  it('cleans a name stored with a dash and lower-case parts', () => {
    expect(displayWorkoutName('Weight lifting — medium, 60 min')).toBe('Weight Lifting, Medium, 60 min')
    expect(displayWorkoutName('Run — high, 15 min')).toBe('Run, High, 15 min')
    expect(displayWorkoutName('Leg strength training — 35 min')).toBe('Leg Strength Training, 35 min')
  })
  it('leaves every other name exactly as it was typed', () => {
    expect(displayWorkoutName('Push')).toBe('Push')
    expect(displayWorkoutName('morning yoga')).toBe('morning yoga')
    expect(displayWorkoutName('Weight Lifting, Medium, 60 min')).toBe('Weight Lifting, Medium, 60 min')
  })
})
