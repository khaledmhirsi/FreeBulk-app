import { describe, expect, it } from 'vitest'
import { workoutTile } from './stat-tiles-core'

describe('workoutTile', () => {
  it('names the day type in one word when nothing is logged', () => {
    expect(workoutTile([], true)).toEqual({ value: 'Training', spoken: 'Training day, nothing logged' })
    expect(workoutTile([], false)).toEqual({ value: 'Rest', spoken: 'Rest day, nothing logged' })
  })

  it('shows one workout by the first word of its name, and speaks the whole name', () => {
    expect(workoutTile([{ name: 'Push' }], false)).toEqual({ value: 'Push', spoken: 'Push' })
    expect(workoutTile([{ name: 'Upper Body' }], true)).toEqual({ value: 'Upper', spoken: 'Upper Body' })
    expect(workoutTile([{ name: 'Weight Lifting, Medium, 60 min' }], true)).toEqual({ value: 'Weight', spoken: 'Weight Lifting, Medium, 60 min' })
    expect(workoutTile([{ name: 'Run, High, 15 min' }], true).value).toBe('Run')
  })

  it('never shows more than 10 characters', () => {
    const { value, spoken } = workoutTile([{ name: 'Calisthenics' }], true)
    expect(value).toBe('Calisthen…')
    expect(value.length).toBe(10)
    expect(spoken).toBe('Calisthenics')
    expect(workoutTile([{ name: 'Kettlebell' }], true).value).toBe('Kettlebell')
  })

  it('counts a workout whose name is blank', () => {
    expect(workoutTile([{ name: '   ' }], true).value).toBe('1 Done')
  })

  it('counts several workouts', () => {
    expect(workoutTile([{ name: 'Run' }, { name: 'Weights' }], true)).toEqual({ value: '2 Done', spoken: '2 workouts logged' })
  })
})
