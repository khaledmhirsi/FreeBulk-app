import { existsSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { SEEDED_BASELINES } from '@nutai/confidence'
import { VisionPayloadZ } from '@nutai/core-schema'
import type { DbAdapter } from '@nutai/db-adapter'
import { openNodeDb } from '@nutai/db-adapter/node'
import type { FoodDb, PersonalPriors } from '@nutai/gram-engine'
import { recomputeAfterEdit, runPipeline, type ScanResult } from '@nutai/pipeline'
import { _resetPortionCache, loadFoodDb } from '../db/portions'
import { DESCRIBED_MEAL_FIXTURE } from '../inference/pathA/described-meal.fixture'
import { finishDescribed, needsPick, parseDescription, splitDescription } from './describe-core'

const amounts = (text: string) => splitDescription(text).map((p) => [p.food, p.amount?.value ?? null, p.amount?.unit ?? null])

describe('the offline parser reads "<amount> <unit> <food>"', () => {
  it('reads the sentence the feature exists for', () => {
    expect(amounts('200 g chicken breast, a cup of cooked rice and a tablespoon of olive oil')).toEqual([
      ['chicken breast', 200, 'g'],
      ['cooked rice', 1, 'cup'],
      ['olive oil', 1, 'tbsp'],
    ])
  })

  it('reads dictation, which drops the commas', () => {
    expect(amounts('I had 200 g chicken breast a cup of cooked rice 2 eggs and 1 1/2 tbsp olive oil.')).toEqual([
      ['chicken breast', 200, 'g'],
      ['cooked rice', 1, 'cup'],
      ['eggs', 2, 'count'],
      ['olive oil', 1.5, 'tbsp'],
    ])
  })

  it('converts exact units and leaves household measures for the food database', () => {
    expect(amounts('0.5 kg potatoes; 8 oz steak; 1 lb ground beef; 1 l milk; 250ml juice; 2 tsp honey')).toEqual([
      ['potatoes', 500, 'g'],
      ['steak', 226.8, 'g'],
      ['ground beef', 453.6, 'g'],
      ['milk', 1000, 'ml'],
      ['juice', 250, 'ml'],
      ['honey', 2, 'tsp'],
    ])
  })

  it('reads counts, fractions, number words and a trailing amount', () => {
    expect(amounts('2 eggs, half an avocado, 1/2 cup oats, three slices of bread, chicken breast 150g, a banana')).toEqual([
      ['eggs', 2, 'count'],
      ['avocado', 0.5, 'count'],
      ['oats', 0.5, 'cup'],
      ['bread', 3, 'count'],
      ['chicken breast', 150, 'g'],
      ['banana', 1, 'count'],
    ])
  })

  it('does not mistake the start of a food for a unit or a number', () => {
    expect(amounts('2 grapes, 1 lime, avocado toast, 2 large eggs')).toEqual([
      ['grapes', 2, 'count'],
      ['lime', 1, 'count'],
      ['avocado toast', null, null],
      ['large eggs', 2, 'count'],
    ])
  })

  it('states no amount for a vague one: the portion ladder handles those', () => {
    expect(amounts('some rice, a bowl of pasta, a glass of milk, broccoli')).toEqual([
      ['rice', null, null],
      ['pasta', null, null],
      ['milk', null, null],
      ['broccoli', null, null],
    ])
  })

  it('reads fluid ounces as volume, ounces and pounds as weight', () => {
    expect(amounts('8 fl oz milk, 6 oz chicken breast, 1 lb ground beef, 12 fl. oz cola')).toEqual([
      ['milk', 236.56, 'ml'],
      ['chicken breast', 170.1, 'g'],
      ['ground beef', 453.6, 'g'],
      ['cola', 354.84, 'ml'],
    ])
  })

  it('a decimal comma is one amount', () => {
    expect(splitDescription('1,5 cups of rice')).toEqual([{ food: 'rice', amount: { value: 1.5, unit: 'cup' } }])
    expect(amounts('1,000 g yogurt')).toEqual([['yogurt', 1000, 'g']])
  })

  it('an amount after a comma belongs to the food before it', () => {
    expect(amounts('chicken breast, 200g, 2 eggs')).toEqual([
      ['chicken breast', 200, 'g'],
      ['eggs', 2, 'count'],
    ])
  })

  it('a stated trailing amount wins over a size or a vague word', () => {
    expect(amounts('a big steak, 300g, some rice, 200g')).toEqual([
      ['steak', 300, 'g'],
      ['rice', 200, 'g'],
    ])
  })

  it('does not split on "&"', () => {
    expect(amounts('m&ms, ben & jerry\'s')).toEqual([
      ['m&ms', null, null],
      ["ben & jerry's", null, null],
    ])
  })

  it('a number word that starts a food name is not a count', () => {
    expect(amounts('seven layer dip, twelve grain bread, five spice chicken, three bean salad, four cheese pizza, a quarter pounder')).toEqual([
      ['seven layer dip', null, null],
      ['twelve grain bread', null, null],
      ['five spice chicken', null, null],
      ['three bean salad', null, null],
      ['four cheese pizza', null, null],
      ['quarter pounder', 1, 'count'],
    ])
    expect(amounts('half a dozen eggs')).toEqual([['eggs', 6, 'count']])
  })

  it('number words beyond six', () => {
    expect(splitDescription('seven eggs')[0]!.amount).toEqual({ value: 7, unit: 'count' })
    expect(amounts('a dozen eggs, twelve almonds, ten grapes')).toEqual([
      ['eggs', 12, 'count'],
      ['almonds', 12, 'count'],
      ['grapes', 10, 'count'],
    ])
  })

  it('"a half cup", "half a cup", "a quarter cup" and "½ cup" are one amount each', () => {
    expect(amounts('a half cup of oats, half a cup of rice, a quarter cup of almonds, ½ cup oats, 1½ cups milk')).toEqual([
      ['oats', 0.5, 'cup'],
      ['rice', 0.5, 'cup'],
      ['almonds', 0.25, 'cup'],
      ['oats', 0.5, 'cup'],
      ['milk', 1.5, 'cup'],
    ])
  })

  it('an article with a size word is a size, not a stated count', () => {
    const [steak, egg] = splitDescription('a big steak, an egg')
    expect(steak).toMatchObject({ food: 'steak', amount: null, size: 'large' })
    expect(egg).toMatchObject({ food: 'egg', amount: { value: 1, unit: 'count' } })
    expect(splitDescription('a small banana')[0]).toMatchObject({ food: 'banana', amount: null, size: 'small' })
  })

  it('keeps scoops, cans and handfuls as their own measures, never a count of the food', () => {
    expect(splitDescription('1 scoop whey, a can of tuna, a handful of almonds, 2 tins of beans')).toEqual([
      { food: 'whey', amount: null, measure: { unit: 'scoop', value: 1 } },
      { food: 'tuna', amount: null, measure: { unit: 'can', value: 1 } },
      { food: 'almonds', amount: null, measure: { unit: 'handful', value: 1 } },
      { food: 'beans', amount: null, measure: { unit: 'can', value: 2 } },
    ])
  })

  it('passes a can, scoop or handful through as the stated amount, for the food’s own portion row to weigh', () => {
    const stated = (t: string) => parseDescription(t)!.items[0]!.stated_amount
    expect(stated('2 cans of tuna')).toEqual({ unit: 'can', value: 2 })
    expect(stated('1 scoop whey')).toEqual({ unit: 'scoop', value: 1 })
    expect(stated('a handful of almonds')).toEqual({ unit: 'handful', value: 1 })
    expect(VisionPayloadZ.safeParse(parseDescription('a can of tuna, a handful of almonds')).success).toBe(true)
  })

  it('does not split a dish name on "and"', () => {
    expect(amounts('mac and cheese, 300 g rice and beans, fish and chips and a peanut butter and jelly sandwich')).toEqual([
      ['mac and cheese', null, null],
      ['rice and beans', 300, 'g'],
      ['fish and chips', null, null],
      ['peanut butter and jelly sandwich', 1, 'count'],
    ])
    // Two foods joined by "and" are still two foods.
    expect(amounts('2 eggs and toast, rice and chicken')).toEqual([
      ['eggs', 2, 'count'],
      ['toast', null, null],
      ['rice', null, null],
      ['chicken', null, null],
    ])
  })

  it('types a plain staple as the form people mostly eat, and says so on the row', () => {
    const item = (t: string) => parseDescription(t)!.items[0]!
    expect(item('200 g chicken breast')).toMatchObject({ name: 'Chicken breast (cooked)', canonical_food_key: 'chicken breast, roasted' })
    expect(item('1 cup milk')).toMatchObject({ name: 'Milk (whole)', canonical_food_key: 'milk, whole' })
    // What the user typed wins over the default.
    expect(item('a cup of cooked rice')).toMatchObject({ name: 'Cooked rice (white)', canonical_food_key: 'rice, white, cooked' })
    expect(item('100 g grilled chicken breast').canonical_food_key).toBe('chicken breast, grilled')
    expect(item('1 scoop whey').name).toBe('Whey (1 scoop, about 30 g: check your tub)')
    expect(item('100 g xyzzy')).toMatchObject({ name: 'Xyzzy', canonical_food_key: 'xyzzy' })
  })

  it('emits a payload the same validator accepts, and nothing for empty text', () => {
    expect(VisionPayloadZ.safeParse(parseDescription('200 g chicken, 2 eggs')).success).toBe(true)
    expect(parseDescription('  ,  ')).toBeNull()
  })
})

describe('needsPick', () => {
  it('is a database-origin row with no database food behind it, and nothing else', () => {
    expect(needsPick({ sourceFoodId: null, origin: 'db_search' })).toBe(true)
    expect(needsPick({ sourceFoodId: '12', origin: 'db_search' })).toBe(false)
    // A model estimate is labelled as one; it is not waiting for a pick.
    expect(needsPick({ sourceFoodId: null, origin: 'vision_model' })).toBe(false)
  })
})

const DB_PATH = join(dirname(fileURLToPath(import.meta.url)), '../../assets/nutrition.db')
const maybe = existsSync(DB_PATH) ? describe : describe.skip

maybe('a described meal through the real pipeline and corpus', () => {
  let db: DbAdapter
  let foodDb: FoodDb
  const priors: PersonalPriors = { get: () => null, containers: new Map() }

  beforeAll(async () => {
    db = openNodeDb(DB_PATH, { readonly: true })
    _resetPortionCache()
    foodDb = await loadFoodDb(db)
  })
  afterAll(async () => {
    _resetPortionCache()
    await db.close()
  })

  async function run(raw: unknown, requirePicks: boolean) {
    const piped = await runPipeline(raw, { db, priors, baselines: SEEDED_BASELINES, path: 'cloud', now: 0 }, foodDb)
    const result = finishDescribed(piped as ScanResult, { engineId: 'describe-test', promptVersion: 'p1', requirePicks })
    const re = recomputeAfterEdit(result.meal, result.items)
    const row = (name: RegExp) => re.meal.ingredients.find((r) => name.test(r.displayName))!
    return { result, ...re, row }
  }

  it('fixture response: every stated amount wins, and only the unstated one keeps a wide band', async () => {
    const { row, bands, meal } = await run(DESCRIBED_MEAL_FIXTURE, false)

    const chicken = row(/chicken/i)
    expect(chicken.grams).toBe(200) // not the model's 140
    expect(chicken.gramPathway).toBe('user_edited')
    expect(chicken.sourceFoodId).not.toBeNull()

    expect(row(/rice/i).grams).toBe(158) // USDA's cup of this rice, not the model's 240
    expect(row(/olive/i).grams).toBeCloseTo(13.5, 5)
    expect(row(/egg/i).grams).toBe(88) // 2 x the corpus's 44 g unit egg, not the model's 100
    expect(row(/egg/i).gramPathway).toBe('discrete_count')

    const broccoli = row(/broccoli/i)
    expect(broccoli.gramPathway).not.toBe('user_edited')

    // The stated rows' bands drop the whole portion share; the estimate keeps it.
    expect(bands[chicken.id]!.tier).toBe('none')
    expect(bands[row(/olive/i).id]!.tier).toBe('none')
    expect(bands[broccoli.id]!.halfPct).toBeGreaterThanOrEqual(0.3)
    expect(bands[row(/egg/i).id]!.halfPct).toBeLessThan(bands[broccoli.id]!.halfPct)

    expect(meal.engineId).toBe('describe-test')
    expect(meal.promptVersion).toBe('p1')
  })

  it('offline: a confident match is a database row; an ambiguous or unknown name waits for a pick', async () => {
    const { result, row, totals } = await run(
      parseDescription('200 g cheese, a tablespoon of olive oil and 100 g xyzzy stuff'),
      true,
    )

    const oil = row(/olive/i)
    expect(needsPick(oil)).toBe(false)
    expect(oil.grams).toBeCloseTo(13.5, 5)
    expect(oil.isEstimate).toBe(false)

    // "cheese" is swiss, cheddar, fontina…: different foods, no silent guess.
    const cheese = row(/cheese/i)
    expect(needsPick(cheese)).toBe(true)
    expect(cheese.grams).toBe(200)
    expect(cheese.nutrientSnapshot.kcal).toBe(0)
    expect(cheese.isEstimate).toBe(false)
    expect(result.items.find((i) => i.row.id === cheese.id)!.candidates!.length).toBeGreaterThan(1)

    const unknown = row(/xyzzy/i)
    expect(needsPick(unknown)).toBe(true)
    expect(result.items.find((i) => i.row.id === unknown.id)!.candidates ?? []).toHaveLength(0)

    // Only the matched row counts toward the meal: 200 g of any cheese is 600+ kcal.
    expect(totals.kcal).toBeGreaterThan(100)
    expect(totals.kcal).toBeLessThan(150)
    expect(result.questions.some((q) => q.question.id === 'portion_eaten')).toBe(false)
  })

  it('offline: an unstated amount is an estimate with a wide band, never a stated weight', async () => {
    const { row, bands } = await run(parseDescription('some broccoli'), true)
    const broccoli = row(/broccoli/i)
    expect(broccoli.gramPathway).not.toBe('user_edited')
    expect(bands[broccoli.id]!.halfPct).toBeGreaterThanOrEqual(0.3)
  })
})
