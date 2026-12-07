import { describe, expect, it } from 'vitest'
import { tabTitle } from './tab-title-core'

describe('tabTitle', () => {
  it('is the tab name on today', () => {
    expect(tabTitle('Food', '2026-12-07', '2026-12-07')).toBe('Food')
  })
  it('names a past day', () => {
    expect(tabTitle('Food', '2026-12-05', '2026-12-07')).toBe('Sat 5 Dec')
    expect(tabTitle('Workouts', '2026-11-30', '2026-12-07')).toBe('Mon 30 Nov')
  })
})
