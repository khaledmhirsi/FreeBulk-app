import { describe, expect, it } from 'vitest'
import { tabOf } from './last-tab'

describe('tabOf', () => {
  it('names the tab a path belongs to', () => {
    expect(tabOf('/')).toBe('home')
    expect(tabOf('/food')).toBe('food')
    expect(tabOf('/profile/data')).toBe('profile')
  })
  it('is null for a screen pushed on top of the tabs', () => {
    expect(tabOf('/camera')).toBeNull()
    expect(tabOf('/meal')).toBeNull()
  })
})
