import { describe, expect, it } from 'vitest'
import { cardValues, previewScale, shareMealParams } from './share-card-core'

describe('cardValues', () => {
  it('rounds each value and drops units', () => {
    expect(cardValues({ kcal: 612.4, protein_g: 47.5, carbs_g: 0, fat_g: 0.4 })).toEqual({
      protein: '48',
      kcal: '612',
      carbs: '0',
      fat: '0',
    })
  })

  it('adds a thousands separator like the meal screen', () => {
    expect(cardValues({ kcal: 1234.4, protein_g: 5, carbs_g: 10000, fat_g: 999 })).toMatchObject({
      kcal: (1234).toLocaleString(),
      carbs: (10000).toLocaleString(),
      fat: '999',
    })
  })

  it('shows 0 for NaN, negative and negative zero', () => {
    expect(cardValues({ kcal: NaN, protein_g: -3, carbs_g: -0.2, fat_g: Infinity })).toEqual({
      protein: '0',
      kcal: '0',
      carbs: '0',
      fat: '0',
    })
  })
})

describe('previewScale', () => {
  it('fits the card, laid out at export size in points, to the available width', () => {
    // Story at 3x is 360 x 640 pt; 300 pt wide is the limit.
    expect(previewScale('story', 300, 1000, 3)).toBeCloseTo(300 / 360)
    // Post at 2x is 540 x 675 pt.
    expect(previewScale('post', 270, 1000, 2)).toBeCloseTo(0.5)
  })

  it('fits to the available height when that is the tighter limit', () => {
    expect(previewScale('story', 1000, 320, 3)).toBeCloseTo(0.5)
  })

  it('gives the same preview width in pixels at any pixel ratio', () => {
    for (const ratio of [1, 2, 2.625, 3]) expect(previewScale('story', 330, 2000, ratio) * (1080 / ratio)).toBeCloseTo(330)
  })
})

describe('shareMealParams', () => {
  it('round-trips the numbers as strings', () => {
    const p = shareMealParams({ photoUri: 'file:///meals/a.jpg', kcal: 612.4, protein_g: 47.5, carbs_g: 30, fat_g: 0.4 })
    expect(p).toEqual({ photoUri: 'file:///meals/a.jpg', kcal: '612.4', protein: '47.5', carbs: '30', fat: '0.4' })
    expect(cardValues({ kcal: Number(p.kcal), protein_g: Number(p.protein), carbs_g: Number(p.carbs), fat_g: Number(p.fat) })).toEqual({
      protein: '48',
      kcal: '612',
      carbs: '30',
      fat: '0',
    })
  })
})
