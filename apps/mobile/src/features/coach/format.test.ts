import { describe, expect, it } from 'vitest'
import { rowLineText } from './format'

const m = { kcal: 843.4, protein_g: 63.6, carbs_g: 0, fat_g: 0 }

describe('rowLineText', () => {
  it('drops the portion prefix at 1×', () => {
    expect(rowLineText(m, 1, 4)).toBe('+64 g protein · 843 kcal · 4 min')
  })
  it('prefixes other portions and omits minutes when unknown', () => {
    expect(rowLineText(m, 1.5)).toBe('1.5× · +64 g protein · 843 kcal')
  })
  it('marks an eating-out estimate', () => {
    expect(rowLineText(m, 1, undefined, true)).toBe('+64 g protein · 843 kcal · estimate')
  })
})
