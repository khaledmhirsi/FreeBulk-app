import { describe, expect, it } from 'vitest'
import { AMOUNT_ML } from '@nutai/core-schema'
import { amountHint, gPerMlFromJson, gPerMlOf, gramsFromShown, packGramsFor, parseAmount, shownAmount } from './amount-core'

const tag = (gPerMl?: number) => [{ type: AMOUNT_ML, userConfirmed: true, ...(gPerMl === undefined ? {} : { gPerMl }) }]

describe('amounts in ml', () => {
  it('a 208 g pack row at 1.04 g/ml shows 200 ml', () => {
    const k = gPerMlOf(tag(1.04))
    expect(k).toBe(1.04)
    const s = shownAmount(208, k)
    expect(s.unit).toBe('ml')
    expect(s.value).toBeCloseTo(200)
  })
  it('typing 250 in an ml row stores 260 g', () => expect(gramsFromShown(250, 1.04)).toBeCloseTo(260))
  it('x2 on 200 ml is 400 ml, 416 g', () => {
    const s = shownAmount(208, 1.04)
    expect(s.value * 2).toBeCloseTo(400)
    expect(gramsFromShown(s.value * 2, 1.04)).toBeCloseTo(416)
  })
  it('a row with no tag shows grams', () => {
    expect(gPerMlOf([{ type: 'cooking_fat', userConfirmed: true }])).toBeNull()
    expect(gPerMlOf(null)).toBeNull()
    expect(shownAmount(170, null)).toEqual({ value: 170, unit: 'g' })
    expect(gramsFromShown(170, null)).toBe(170)
  })
  it('a zero, negative or non-finite gPerMl is ignored', () => {
    for (const v of [0, -1, Number.NaN, Number.POSITIVE_INFINITY, undefined]) expect(gPerMlOf(tag(v))).toBeNull()
  })
  it('missing or malformed assumptions_json reads as grams', () => {
    expect(gPerMlFromJson(null)).toBeNull()
    expect(gPerMlFromJson('{oops')).toBeNull()
    expect(gPerMlFromJson('{"a":1}')).toBeNull()
    expect(gPerMlFromJson(JSON.stringify(tag(1.04)))).toBe(1.04)
  })
})

describe('typed amounts', () => {
  it('parses a comma decimal and a dot decimal', () => {
    expect(parseAmount('12,5')).toBe(12.5)
    expect(parseAmount('0,5')).toBe(0.5)
    expect(parseAmount(' 62.5 ')).toBe(62.5)
  })
  it('reads a group of three after a comma or dot as thousands, as Describe does', () => {
    expect(parseAmount('1,000')).toBe(1000)
    expect(parseAmount('1,500')).toBe(1500)
    expect(parseAmount('2.000')).toBe(2000)
    expect(parseAmount('1,5')).toBe(1.5)
    expect(parseAmount('1,50')).toBe(1.5)
    // A leading zero is never a thousands group.
    expect(parseAmount('0,500')).toBe(0.5)
    expect(parseAmount('5,001')).toBeNull()
    expect(parseAmount('12,345')).toBeNull()
  })
  it('refuses empty, text, trailing text, two separators, zero, negative and above 5,000', () => {
    for (const t of ['', ' ', 'abc', '12abc', '1,5,3', '1.5.3', '0', '-5', '5000.1', '99999']) expect(parseAmount(t)).toBeNull()
    expect(parseAmount('5000')).toBe(5000)
  })
  it('hints what still counts once something unusable is typed, never while empty or fine', () => {
    expect(amountHint('', 200, 'g')).toBeNull()
    expect(amountHint('12,5', 200, 'g')).toBeNull()
    expect(amountHint('99999', 200, 'g')).toBe('Not used. Still counting 200 g. Enter more than 0 and up to 5,000 g.')
    expect(amountHint('12abc', 250, 'ml')).toContain('Still counting 250 ml')
  })
})

describe('whole pack', () => {
  it('a pack in the row grams', () => {
    expect(packGramsFor({ amount: 360, unit: 'ml' }, 1.03)).toBeCloseTo(370.8)
    expect(packGramsFor({ amount: 250, unit: 'g' }, null)).toBe(250)
    expect(packGramsFor({ amount: 250, unit: 'g' }, 1.03)).toBe(250)
    expect(packGramsFor({ amount: 360, unit: 'ml' }, null)).toBeNull()
    expect(packGramsFor({ amount: 0, unit: 'g' }, null)).toBeNull()
  })
})
