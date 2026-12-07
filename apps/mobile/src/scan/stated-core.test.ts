import { describe, expect, it } from 'vitest'
import { validatePayload } from '@nutai/pipeline'
import { estimateGrams } from '@nutai/gram-engine'
import { DESCRIBED_MEAL_FIXTURE } from '../inference/pathA/described-meal.fixture'
import { dropStatedAmounts, keepStatedAmountsIn, statedIn } from './stated-core'

describe('a photo states nothing', () => {
  it('removes every stated_amount a model put on a photo payload, and touches nothing else', () => {
    const payload = validatePayload(dropStatedAmounts(DESCRIBED_MEAL_FIXTURE))!
    expect(payload.items.map((i) => i.stated_amount)).toEqual([null, null, null, null, null])
    expect(payload.items.map((i) => i.name)).toEqual(DESCRIBED_MEAL_FIXTURE.items.map((i) => i.name))
    expect(payload.items[0]!.model_gram_estimate).toBe(140)
  })

  it('so a "200 g" the model read off a package is an estimate, never "you entered the amount"', () => {
    const chicken = validatePayload(dropStatedAmounts(DESCRIBED_MEAL_FIXTURE))!.items[0]!
    const g = estimateGrams({
      item: chicken,
      priors: { get: () => null, containers: new Map() },
      db: { fnddsPortionGrams: () => null },
      resolved: null,
    })
    expect(g.pathway).toBe('model_guess')
    expect(g.grams).toBe(140)
    expect(g.halfPct).toBeGreaterThanOrEqual(0.375)
  })

  it('leaves the original payload and anything that is not a payload alone', () => {
    dropStatedAmounts(DESCRIBED_MEAL_FIXTURE)
    expect(DESCRIBED_MEAL_FIXTURE.items[0]!.stated_amount).toEqual({ value: 200, unit: 'g' })
    expect(dropStatedAmounts(null)).toBeNull()
    expect(dropStatedAmounts('nope')).toBe('nope')
    expect(dropStatedAmounts({ items: 'x' })).toEqual({ items: 'x' })
  })
})

describe('a stated amount survives only when the user\'s own words contain it', () => {
  const amounts = (raw: unknown) => (raw as typeof DESCRIBED_MEAL_FIXTURE).items.map((i) => i.stated_amount)

  it('keeps every amount actually written in the description', () => {
    const text = '200 g chicken breast, a cup of rice, 1 tbsp olive oil, two eggs and some broccoli'
    expect(amounts(keepStatedAmountsIn(DESCRIBED_MEAL_FIXTURE, text))).toEqual(amounts(DESCRIBED_MEAL_FIXTURE))
  })

  it('binds an amount to the food it was written next to', () => {
    const chickenOnRice = {
      items: [
        { name: 'Chicken breast', stated_amount: null },
        { name: 'Cooked white rice', stated_amount: { value: 200, unit: 'g' } },
      ],
    }
    expect(amounts(keepStatedAmountsIn(chickenOnRice, '200 g chicken and some rice'))).toEqual([null, null])
    const both = {
      items: [
        { name: 'Chicken breast', stated_amount: { value: 200, unit: 'g' } },
        { name: 'Cooked white rice', stated_amount: { value: 1, unit: 'cup' } },
      ],
    }
    expect(amounts(keepStatedAmountsIn(both, '200 g chicken breast, a cup of rice'))).toEqual(amounts(both))
  })

  it('drops an amount the model invented', () => {
    expect(statedIn({ value: 350, unit: 'g' }, 'some rice')).toBe(false)
    expect(statedIn({ value: 200, unit: 'g' }, '200 g chicken')).toBe(true)
    expect(statedIn({ value: 200, unit: 'g' }, '200g chicken')).toBe(true)
    // The number is there but as another unit: not a gram figure the user gave.
    expect(statedIn({ value: 200, unit: 'g' }, '200 ml milk')).toBe(false)
    const out = keepStatedAmountsIn(DESCRIBED_MEAL_FIXTURE, 'chicken, rice, oil and eggs')
    expect(amounts(out)).toEqual([null, null, null, null, null])
  })

  it('reads counts and fractions written as words', () => {
    expect(statedIn({ value: 2, unit: 'count' }, 'two eggs')).toBe(true)
    expect(statedIn({ value: 3, unit: 'count' }, 'two eggs')).toBe(false)
    expect(statedIn({ value: 1, unit: 'cup' }, 'a cup of rice')).toBe(true)
    expect(statedIn({ value: 0.5, unit: 'tbsp' }, 'half a tablespoon of oil')).toBe(true)
  })

  it('a number word that starts a food name is not a count', () => {
    for (const [n, text] of [[7, 'seven layer dip'], [12, 'twelve grain bread'], [5, 'five spice chicken'], [3, 'three bean salad'], [4, 'four cheese pizza']] as const) {
      expect(statedIn({ value: n, unit: 'count' }, text), text).toBe(false)
    }
    expect(statedIn({ value: 0.25, unit: 'count' }, 'a quarter pounder')).toBe(false)
    expect(statedIn({ value: 1, unit: 'count' }, 'a quarter pounder')).toBe(true)
    expect(statedIn({ value: 6, unit: 'count' }, 'half a dozen eggs')).toBe(true)
  })

  it('handles 1/2 cup, mixed numbers and a decimal comma', () => {
    expect(statedIn({ value: 0.5, unit: 'cup' }, '1/2 cup oats')).toBe(true)
    expect(statedIn({ value: 1.5, unit: 'cup' }, '1 1/2 cups milk')).toBe(true)
    expect(statedIn({ value: 1.5, unit: 'scoop' }, '1,5 scoops whey')).toBe(true)
    expect(statedIn({ value: 1500, unit: 'ml' }, '1,5 l water')).toBe(true)
    expect(statedIn({ value: 1000, unit: 'g' }, '1,000 g potatoes')).toBe(true)
  })

  it('accepts the exact conversions the prompt allows (oz, lb, kg to g; l, fl oz to ml)', () => {
    expect(statedIn({ value: 226.8, unit: 'g' }, 'an 8 oz steak')).toBe(true)
    expect(statedIn({ value: 227, unit: 'g' }, '8oz steak')).toBe(true)
    expect(statedIn({ value: 453.6, unit: 'g' }, '1 lb ground beef')).toBe(true)
    expect(statedIn({ value: 355, unit: 'ml' }, '12 fl oz soda')).toBe(true)
  })

  it('on a fix, only the correction counts, not the rows the model wrote before', () => {
    expect(statedIn({ value: 150, unit: 'g' }, 'the chicken was 150 grams')).toBe(true)
    expect(statedIn({ value: 170, unit: 'g' }, 'the rice was smaller')).toBe(false)
  })
})
