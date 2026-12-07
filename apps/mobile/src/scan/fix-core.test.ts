import { describe, expect, it } from 'vitest'
import { PROVISIONAL_MATCH } from '@nutai/confidence'
import type { IngredientRow } from '@nutai/core-schema'
import type { ScanResult } from '@nutai/pipeline'
import { keepEdits } from './fix-core'

/**
 * A Fix sends the reviewed rows as text and runs the reply through the whole
 * pipeline again. The Fix screen promises "Your other edits stay put": these
 * are the edits, and what happens to each.
 */

const row = (over: Partial<IngredientRow> = {}): IngredientRow => ({
  id: 'item-0',
  displayName: 'Grilled chicken breast',
  sourceFoodId: '1',
  grams: 170,
  nutrientSnapshot: { kcal: 165, protein_g: 31, fat_g: 3.6, carbs_g: 0, fiber_g: 0, sugar_g: 0, sodium_mg: 74 },
  origin: 'db_search',
  gramPathway: 'model_guess',
  bandHalfPct: 0.3,
  isEstimate: false,
  assumptions: [],
  ...over,
})

/** `resolved`: the rows as the pipeline matched them. `shown`: the rows on Review now (default: the same). */
const scan = (resolved: IngredientRow[], shown: IngredientRow[] = resolved): ScanResult =>
  ({
    items: resolved.map((r) => ({ row: r, resolution: 'auto_accept', gramPathway: r.gramPathway })),
    meal: { id: 'm', loggedAt: '', ingredients: shown, portionEatenFraction: 1, engineId: 'photo-scan', promptVersion: null, schemaVersion: null, clampFlags: [] },
  }) as unknown as ScanResult

const OTHER = { kcal: 239, protein_g: 27, fat_g: 14, carbs_g: 0, fiber_g: 0, sugar_g: 0, sodium_mg: 82 }
const rowsOf = (s: ScanResult) => s.meal.ingredients

describe('keepEdits', () => {
  it('a typed amount comes back as typed, not re-estimated', () => {
    const before = scan([row()], [row({ grams: 250, gramPathway: 'user_edited' })])
    const { scan: out } = keepEdits(scan([row({ grams: 85 })]), before, 'add the sauce')
    expect(rowsOf(out)[0]).toMatchObject({ grams: 250, gramPathway: 'user_edited' })
  })

  it('a new amount stated in the correction wins over the typed one', () => {
    const before = scan([row()], [row({ grams: 250, gramPathway: 'user_edited' })])
    const next = scan([row({ grams: 300, gramPathway: 'user_edited' })])
    expect(rowsOf(keepEdits(next, before, 'the chicken was 300 g').scan)[0]!.grams).toBe(300)
  })

  it('a count or a volume stated in the correction wins over the typed amount too', () => {
    const egg = { displayName: 'Boiled egg', grams: 150, gramPathway: 'user_edited' as const }
    const before = scan([row({ displayName: 'Boiled egg' })], [row(egg)])
    const next = scan([row({ displayName: 'Boiled egg', grams: 150 * (3 / 2.5), gramPathway: 'discrete_count' })])
    expect(rowsOf(keepEdits(next, before, 'it was 3 boiled eggs').scan)[0]).toMatchObject({ grams: 180, gramPathway: 'discrete_count' })
  })

  it('a food chosen from "Did you mean" stays chosen, and is settled', () => {
    const provisional = [{ type: PROVISIONAL_MATCH, userConfirmed: false }]
    const before = scan([row({ assumptions: provisional })], [row({ sourceFoodId: '999', nutrientSnapshot: OTHER, assumptions: [{ type: PROVISIONAL_MATCH, userConfirmed: true }] })])
    const { scan: out, kept } = keepEdits(scan([row({ assumptions: provisional })]), before, 'add the sauce')
    expect(rowsOf(out)[0]).toMatchObject({ sourceFoodId: '999', nutrientSnapshot: OTHER, origin: 'db_search', isEstimate: false })
    expect(rowsOf(out)[0]!.assumptions).toEqual([{ type: PROVISIONAL_MATCH, userConfirmed: true }])
    expect(kept).toEqual(['item-0'])
  })

  it('a food chosen for a row the database missed stays chosen', () => {
    const miss = row({ sourceFoodId: null, origin: 'vision_model', isEstimate: true })
    const before = scan([miss], [row({ sourceFoodId: '999', nutrientSnapshot: OTHER })])
    expect(rowsOf(keepEdits(scan([miss]), before, 'add rice').scan)[0]).toMatchObject({ sourceFoodId: '999', origin: 'db_search', isEstimate: false })
  })

  it('published numbers applied to a row stay, with their source, and it is not looked up again', () => {
    const miss = row({ displayName: 'Spicy Chicken Sandwich', sourceFoodId: null, origin: 'vision_model', isEstimate: true })
    const web = { ...miss, origin: 'web_lookup' as const, isEstimate: false, sourceUrl: 'https://example.com/n', nutrientSnapshot: OTHER, bandHalfPct: 0.1 }
    const { scan: out, kept } = keepEdits(scan([miss]), scan([miss], [web]), 'add fries')
    expect(rowsOf(out)[0]).toMatchObject({ origin: 'web_lookup', sourceUrl: 'https://example.com/n', nutrientSnapshot: OTHER, bandHalfPct: 0.1, isEstimate: false })
    expect(kept).toEqual(['item-0'])
  })

  it('an item added from Search keeps its food and its amount on the row the reply has for it', () => {
    const added = row({ id: 'added-1', displayName: 'Rice, white, cooked', sourceFoodId: '42', nutrientSnapshot: OTHER, grams: 180, gramPathway: 'user_edited', bandHalfPct: 0 })
    const before = scan([row()], [row(), added])
    const next = scan([row(), row({ id: 'item-1', displayName: 'rice, white, cooked', sourceFoodId: '7', grams: 158 })])
    const { scan: out, kept } = keepEdits(next, before, 'the chicken was fried')
    expect(rowsOf(out)[1]).toMatchObject({ id: 'item-1', sourceFoodId: '42', nutrientSnapshot: OTHER, grams: 180, gramPathway: 'user_edited' })
    expect(kept).toEqual(['item-1'])
  })

  it('a food the correction names is matched afresh, but its typed amount still stays', () => {
    const before = scan([row()], [row({ sourceFoodId: '999', nutrientSnapshot: OTHER, grams: 250, gramPathway: 'user_edited' })])
    const { scan: out, kept } = keepEdits(scan([row()]), before, 'the chicken was fried, not grilled')
    expect(rowsOf(out)[0]).toMatchObject({ sourceFoodId: '1', grams: 250, gramPathway: 'user_edited' })
    expect(kept).toEqual([])
  })

  it('leaves alone what the user never touched, a row the Fix renamed, and never puts back a row the Fix dropped', () => {
    const untouched = row({ id: 'item-1', displayName: 'White rice' })
    const before = scan([row(), untouched], [row({ grams: 250, gramPathway: 'user_edited' }), untouched, row({ id: 'added-1', displayName: 'Ketchup', gramPathway: 'user_edited' })])
    const renamed = row({ displayName: 'Turkey breast', grams: 120 })
    const rice = row({ id: 'item-1', displayName: 'White rice', grams: 200 })
    const { scan: out, kept } = keepEdits(scan([renamed, rice]), before, 'that is turkey, and there was no ketchup')
    expect(rowsOf(out)).toEqual([renamed, rice])
    expect(rowsOf(out)[1]).toBe(rice)
    expect(kept).toEqual([])
  })

  it('two rows with one name each take their own edit, in order', () => {
    const egg = (id: string, over: Partial<IngredientRow> = {}) => row({ id, displayName: 'Egg', grams: 50, ...over })
    const before = scan([egg('item-0'), egg('item-1')], [egg('item-0', { grams: 60, gramPathway: 'user_edited' }), egg('item-1', { grams: 45, gramPathway: 'user_edited' })])
    const out = keepEdits(scan([egg('item-0'), egg('item-1')]), before, 'add toast').scan
    expect(rowsOf(out).map((r) => r.grams)).toEqual([60, 45])
  })

  it('keeps the rows as resolved on the items, so a second Fix still sees which food was chosen by hand', () => {
    const before = scan([row()], [row({ sourceFoodId: '999', nutrientSnapshot: OTHER })])
    const first = keepEdits(scan([row()]), before, 'add the sauce').scan
    expect(first.items[0]!.row.sourceFoodId).toBe('1')
    const second = keepEdits(scan([row()]), first, 'add bread').scan
    expect(rowsOf(second)[0]!.sourceFoodId).toBe('999')
  })
})
