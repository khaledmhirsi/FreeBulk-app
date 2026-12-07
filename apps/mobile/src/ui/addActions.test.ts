import { describe, expect, it } from 'vitest'
import { AREAS } from '../theme/area'
import { ADD_ACTIONS, choosesMeal } from './addActions'

describe('ADD_ACTIONS', () => {
  it('lists the ways to log in menu order, scan first', () =>
    expect(ADD_ACTIONS.map((a) => a.key)).toEqual([
      'scan',
      'search',
      'fast',
      'describe',
      'quick',
      'water',
      'exercise',
      'weight',
      'sleep',
    ]))
  it('gives every action an area', () => {
    for (const a of ADD_ACTIONS) expect(AREAS).toContain(a.area)
  })
  it('opens Sleep at /sleep', () => expect(ADD_ACTIONS.find((a) => a.key === 'sleep')?.href).toBe('/sleep'))
  it('adds water in place, with no route', () => expect(ADD_ACTIONS.find((a) => a.key === 'water')?.href).toBeNull())
  it('sets the chosen meal for food actions only', () =>
    expect(ADD_ACTIONS.filter(choosesMeal).map((a) => a.key)).toEqual(['scan', 'search', 'fast', 'describe', 'quick']))
})
