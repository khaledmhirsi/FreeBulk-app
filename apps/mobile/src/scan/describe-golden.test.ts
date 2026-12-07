import { existsSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { SEEDED_BASELINES } from '@nutai/confidence'
import type { DbAdapter } from '@nutai/db-adapter'
import { openNodeDb } from '@nutai/db-adapter/node'
import type { FoodDb } from '@nutai/gram-engine'
import { recomputeAfterEdit, runPipeline, type ScanResult } from '@nutai/pipeline'
import { _resetPortionCache, loadFoodDb } from '../db/portions'
import { gPerMlOf, shownAmount } from './amount-core'
import { finishDescribed, needsAmount, needsPick, parseDescription } from './describe-core'
import { DESCRIBE_EXAMPLES } from './describe-examples'

/**
 * What a lifter types, offline, against the REAL corpus: each phrase must land
 * on the database row named here (names checked with sqlite3 against
 * assets/nutrition.db) with no pick required, and on the stated weight. Volume
 * weights are the row's own portion rows (whole milk: 229 g per cup).
 *
 * grams: a number is the weight the row must carry; 'confirm' means the unit
 * has no weight in the food's portion rows, so the row waits at 0 g for the
 * user; 'estimate' means no amount was stated and the portion ladder guessed.
 */
const GOLDEN: Array<[phrase: string, food: RegExp, grams: number | 'confirm' | 'estimate']> = [
  // Row 4101: "0.5 breast, bone and skin removed", 86 g, so one breast is 172 g.
  // Its "unit (yield from 1 lb ready-to-cook chicken)" row, 52 g, is not one breast.
  ['1 chicken breast', /^Chicken, broilers or fryers, breast, meat only, cooked, roasted$/, 172],
  ['a chicken breast', /^Chicken, broilers or fryers, breast, meat only, cooked, roasted$/, 172],
  // Row 1258 has an oz row and "piece, cooked, excluding refuse (yield from 1 lb raw meat with refuse)", 292 g.
  ['a steak', /^Beef, top sirloin, steak, separable lean only, trimmed to 0" fat, all grades, cooked, broiled$/, 292],
  // Row 7792's only piece row is "0.5 fillet", 178 g: a 356 g fillet is not one piece, so it asks.
  ['1 salmon', /^Fish, salmon, Atlantic, farmed, cooked, dry heat$/, 'confirm'],
  ['half a chicken breast', /^Chicken, broilers or fryers, breast, meat only, cooked, roasted$/, 86],
  ['chicken breast, 200g', /^Chicken, broilers or fryers, breast, meat only, cooked, roasted$/, 200],
  ['seven eggs', /^Egg, whole, raw, fresh$/, 308],
  ['a dozen eggs', /^Egg, whole, raw, fresh$/, 528],
  ['1,5 cups of rice', /^Rice, white, long-grain, regular, enriched, cooked$/, 237],
  ['a half cup of rice', /^Rice, white, long-grain, regular, enriched, cooked$/, 79],
  ['½ cup rice', /^Rice, white, long-grain, regular, enriched, cooked$/, 79],
  ['300 ml whole milk', /^Milk, whole, 3\.25% milkfat, with added vitamin D$/, 309],
  ['200 g chicken breast', /^Chicken, broilers or fryers, breast, meat only, cooked, roasted$/, 200],
  ['6 oz chicken breast', /^Chicken, broilers or fryers, breast, meat only, cooked, roasted$/, 170.1],
  ['chicken breast 150g', /^Chicken, broilers or fryers, breast, meat only, cooked, roasted$/, 150],
  ['100 g grilled chicken breast', /^Chicken, broilers? or fryers, breast, (skinless, boneless, )?meat only, cooked, (grilled|roasted)/, 100],
  ['2 eggs', /^Egg, whole, raw, fresh$/, 88],
  ['an egg', /^Egg, whole, raw, fresh$/, 44],
  ['2 boiled eggs', /^Egg, whole, cooked, hard-boiled$/, 100],
  ['1 cup milk', /^Milk, whole, 3\.25% milkfat, with added vitamin D$/, 229],
  ['8 fl oz milk', /^Milk, whole, 3\.25% milkfat, with added vitamin D$/, 243.66],
  // A stated ml is weighed with milk's density, 1.03 g/ml, like a printed pack volume.
  ['300 ml milk', /^Milk, whole, 3\.25% milkfat, with added vitamin D$/, 309],
  ['a cup of cooked rice', /^Rice, white, long-grain, regular, enriched, cooked$/, 158],
  ['1 cup rice', /^Rice, white, long-grain, regular, enriched, cooked$/, 158],
  ['50 g oats', /^Oats/, 50],
  ['1 banana', /^Bananas, raw$/, 118],
  ['200 g greek yogurt', /^Yogurt, Greek, plain, nonfat/, 200],
  ['1 tbsp olive oil', /^Oil, olive, salad or cooking$/, 13.5],
  ['1 scoop whey protein', /^Beverages, Protein powder whey based$/, 30],
  ['2 scoops of protein powder', /^Beverages, Protein powder whey based$/, 60],
  ['2 slices bread', /^Bread, white, commercially prepared/, 54.6],
  // Row 62's own can row: "can, drained solids", 107 g (sqlite3: food_portions WHERE food_id = 62).
  ['a can of tuna', /^Fish, tuna, light, canned in water, drained solids$/, 107],
  ['2 cans of tuna', /^Fish, tuna, light, canned in water, drained solids$/, 214],
  // Row 7792 has an oz row and a fillet row, no can row: nothing is invented.
  ['a can of salmon', /^Fish, salmon, Atlantic, farmed, cooked, dry heat$/, 'confirm'],
  ['100 g tuna', /^Fish, tuna, light, canned in water/, 100],
  ['200 g ground beef', /^Beef, ground, 85% lean meat \/ 15% fat, crumbles, cooked, pan-browned$/, 200],
  ['1 lb ground beef', /^Beef, ground, 85% lean meat \/ 15% fat, crumbles, cooked, pan-browned$/, 453.6],
  ['200 g beef mince', /^Beef, ground, 85% lean meat \/ 15% fat, crumbles, cooked, pan-browned$/, 200],
  ['150 g salmon', /^Fish, salmon, Atlantic, farmed, cooked, dry heat$/, 150],
  ['200 g potato', /^Potatoes, baked, flesh and skin, without salt$/, 200],
  ['1 potato', /^Potatoes, baked, flesh and skin, without salt$/, 173],
  ['1 sweet potato', /^Sweet potato, cooked, baked in skin, flesh, without salt$/, 114],
  ['100 g pasta', /^Pasta, cooked, enriched, without added salt$/, 100],
  ['100 g cottage cheese', /^Cheese, cottage, creamed, large or small curd$/, 100],
  ['30 g almonds', /^Nuts, almonds$/, 30],
  ['a handful of almonds', /^Nuts, almonds$/, 'confirm'],
  ['2 tbsp peanut butter', /^Peanut butter, smooth style, with salt$/, 32],
  ['100 g broccoli', /^Broccoli, raw$/, 100],
  ['1 tbsp butter', /^Butter, salted$/, 14.2],
  ['a big steak', /^Beef, top sirloin, steak, separable lean only, trimmed to 0" fat, all grades, cooked, broiled$/, 'estimate'],
  // Bread and its neighbours. Weights are each row's own unit row in food_portions.
  // Row 7549: its first slice row is "slice, large", 27 g.
  ['toast', /^Bread, white, commercially prepared, toasted$/, 'estimate'],
  ['a slice of toast', /^Bread, white, commercially prepared, toasted$/, 27],
  ['2 slices of toast', /^Bread, white, commercially prepared, toasted$/, 54],
  // Row 5313: "slice", 25 g.
  ['2 slices whole wheat toast', /^Bread, whole-wheat, commercially prepared, toasted$/, 50],
  ['wholemeal toast', /^Bread, whole-wheat, commercially prepared, toasted$/, 'estimate'],
  // Row 7523: "bagel", 99 g.
  ['1 bagel', /^Bagels, plain, enriched, with calcium propionate \(includes onion, poppy, sesame\)$/, 99],
  // Row 7661: "tortilla", 48 g. A wrap is a flour tortilla, and the row says so.
  ['1 tortilla', /^Tortillas, ready-to-bake or -fry, flour, refrigerated$/, 48],
  ['2 wraps', /^Tortillas, ready-to-bake or -fry, flour, refrigerated$/, 96],
  // Row 5440: "pita, large (6-1/2" dia)", 60 g. Enriched and whole-wheat are one tap away.
  ['1 pita', /^Bread, pita, white, unenriched$/, 60],
  // Row 3510: "cup (8 fl oz)", 245 g.
  ['200 g yogurt', /^Yogurt, plain, low fat$/, 200],
  ['a cup of yogurt', /^Yogurt, plain, low fat$/, 245],
  ['200 g steak', /^Beef, top sirloin, steak, separable lean only, trimmed to 0" fat, all grades, cooked, broiled$/, 200],
  ['200 g mince', /^Beef, ground, 85% lean meat \/ 15% fat, crumbles, cooked, pan-browned$/, 200],
  ['100 g chips', /^Snacks, potato chips, plain, salted$/, 100],
  ['150 g fries', /^Fast foods, potato, french fried in vegetable oil$/, 150],
  ['fries', /^Fast foods, potato, french fried in vegetable oil$/, 'estimate'],
  // Row 4514: "cup (8 fl oz)", 237 g. A bare "a coffee" has no weight in the database.
  ['1 cup coffee', /^Beverages, coffee, brewed, prepared with tap water$/, 237],
  ['a coffee', /^Beverages, coffee, brewed, prepared with tap water$/, 'confirm'],
]

const DB_PATH = join(dirname(fileURLToPath(import.meta.url)), '../../assets/nutrition.db')
const maybe = existsSync(DB_PATH) ? describe : describe.skip

maybe('describe golden: what a lifter types, offline, against the real corpus', () => {
  let db: DbAdapter
  let foodDb: FoodDb
  beforeAll(async () => {
    db = openNodeDb(DB_PATH, { readonly: true })
    _resetPortionCache()
    foodDb = await loadFoodDb(db)
  })
  afterAll(async () => {
    _resetPortionCache()
    await db.close()
  })

  async function described(text: string) {
    const piped = (await runPipeline(
      parseDescription(text),
      { db, priors: { get: () => null, containers: new Map() }, baselines: SEEDED_BASELINES, path: 'cloud', now: 0 },
      foodDb,
    )) as ScanResult
    const result = finishDescribed(piped, { engineId: 'describe-test', promptVersion: null, requirePicks: true })
    return { result, ...recomputeAfterEdit(result.meal, result.items) }
  }

  for (const [phrase, food, grams] of GOLDEN) {
    it(`"${phrase}" → ${food.source}`, async () => {
      const { meal } = await described(phrase)
      expect(meal.ingredients).toHaveLength(1)
      const row = meal.ingredients[0]!
      expect(needsPick(row)).toBe(false)
      const name = (await db.get<{ name: string }>('SELECT name FROM foods WHERE id = ?', [row.sourceFoodId]))?.name
      expect(name).toMatch(food)
      if (typeof grams === 'number') expect(row.grams).toBeCloseTo(grams, 1)
      expect(needsAmount(row)).toBe(grams === 'confirm')
      if (grams === 'confirm') expect(row.grams).toBe(0)
      if (grams === 'estimate') expect(row.gramPathway).not.toBe('user_edited')
    })
  }

  it('the device run: half a chicken breast is weighed as half of one breast, 300 ml of milk shows as 300 ml', async () => {
    const { meal } = await described('2 eggs, half a chicken breast, 300 ml whole milk')
    const [eggs, chicken, milk] = meal.ingredients
    expect(eggs!.grams).toBeCloseTo(88, 1)
    expect(chicken!.grams).toBeGreaterThanOrEqual(60)
    expect(chicken!.grams).toBeLessThanOrEqual(110)
    expect(Math.abs(milk!.grams - 309)).toBeLessThanOrEqual(1)
    expect(shownAmount(milk!.grams, gPerMlOf(milk!.assumptions))).toEqual({ value: expect.closeTo(300, 5), unit: 'ml' })
  })

  it('"1 salmon fillet" asks for the weight, never a 356 g fillet', async () => {
    const { meal } = await described('1 salmon fillet')
    const row = meal.ingredients[0]!
    expect(needsAmount(row)).toBe(true)
    expect(row.grams).toBe(0)
  })

  it('a scoop with no scoop row is a marked ~30 g default with a wide band, never the 150 g fallback', async () => {
    const { meal, bands } = await described('1 scoop whey protein')
    const row = meal.ingredients[0]!
    expect(row.grams).toBe(30)
    expect(row.displayName).toMatch(/about 30 g/)
    expect(bands[row.id]!.halfPct).toBeGreaterThanOrEqual(0.3)
  })

  it('a scoop of a powder that has a scoop row uses that row, and drops the default note', async () => {
    // Row 5801, Whey protein powder isolate: "scoop", amount 3, 86 g.
    const { meal } = await described('1 scoop whey protein isolate')
    const row = meal.ingredients[0]!
    expect(row.grams).toBeCloseTo(86 / 3, 5)
    expect(row.gramPathway).toBe('discrete_count')
    expect(row.displayName).not.toMatch(/about 30 g/)
    expect(needsAmount(row)).toBe(false)
  })

  it('a defaulted staple keeps the alternatives one tap away, everyday ones first', async () => {
    const { result } = await described('200 g chicken breast, 1 cup milk')
    const chicken = result.items.find((i) => /chicken/i.test(i.row.displayName))!
    expect(chicken.row.displayName).toBe('Chicken breast (cooked)')
    // Either auto-accepted or provisional with the alternatives listed: never blank.
    if (chicken.resolution === 'disambiguate') expect(chicken.candidates!.length).toBeGreaterThan(1)
    const milk = result.items.find((i) => /milk/i.test(i.row.displayName))!
    expect(milk.candidates?.[0]?.name ?? 'Milk, whole').toMatch(/^Milk, whole/)
  })

  // No plain default exists for these: the kind decides the numbers. They stay
  // an honest pick, and every candidate offered is the thing that was typed.
  for (const [phrase, relevant] of [
    ['50 g cheese', /^Cheese, /],
    ['2 slices of cheese', /^Cheese, /],
    ['a protein shake', /shake/i],
    ['1 protein bar', /protein.*bar/i],
  ] as const) {
    it(`"${phrase}" is a pick among relevant foods`, async () => {
      const { result, meal } = await described(phrase)
      expect(meal.ingredients).toHaveLength(1)
      const row = meal.ingredients[0]!
      expect(needsPick(row)).toBe(true)
      const candidates = result.items.find((i) => i.row.id === row.id)!.candidates ?? []
      expect(candidates.length).toBeGreaterThan(0)
      for (const c of candidates) expect(c.name).toMatch(relevant)
    })
  }

  it('"a coffee with milk" is coffee and milk, both plain defaults', async () => {
    const { meal } = await described('a coffee with milk')
    expect(meal.ingredients.map((r) => r.displayName)).toEqual(['Coffee (black, brewed)', 'Milk (whole)'])
    expect(meal.ingredients.some(needsPick)).toBe(false)
  })

  for (const example of DESCRIBE_EXAMPLES) {
    it(`example chip "${example}" works offline: every row matched, weighed and counted`, async () => {
      const { meal } = await described(example)
      expect(meal.ingredients).toHaveLength(example.split(',').length)
      for (const row of meal.ingredients) {
        expect(needsPick(row), row.displayName).toBe(false)
        expect(needsAmount(row), row.displayName).toBe(false)
        expect(row.grams, row.displayName).toBeGreaterThan(0)
        expect(row.nutrientSnapshot.kcal, row.displayName).toBeGreaterThan(0)
      }
    })
  }

  it('a dish name stays one row', async () => {
    const { meal } = await described('mac and cheese')
    expect(meal.ingredients).toHaveLength(1)
  })
})
