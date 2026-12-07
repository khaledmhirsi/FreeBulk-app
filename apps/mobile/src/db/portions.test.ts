import { existsSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { beforeEach, describe, expect, it } from 'vitest'
import type { DbAdapter } from '@nutai/db-adapter'
import { openNodeDb } from '@nutai/db-adapter/node'
import { _resetPortionCache, loadFoodDb } from './portions'

/**
 * The bridge from USDA's free-text portion rows to the gram ladder's four
 * keys. A wrong per_unit weight silently scales every count-based estimate,
 * so the mapping must be conservative: unclassifiable rows are dropped, and
 * multi-unit rows ("3 pieces") must never masquerade as one unit.
 */

type Row = {
  food_id: number
  measure_unit: string | null
  modifier: string | null
  amount: number | null
  gram_weight: number
  is_fndds_default: number
}

function fakeDb(rows: Row[]): DbAdapter {
  return { all: async () => rows as never } as unknown as DbAdapter
}

beforeEach(() => _resetPortionCache())

describe('loadFoodDb', () => {
  it('maps size words to small/medium/large', async () => {
    const db = await loadFoodDb(
      fakeDb([
        { food_id: 1, measure_unit: 'undetermined', modifier: 'small', amount: 1, gram_weight: 90, is_fndds_default: 0 },
        { food_id: 1, measure_unit: 'undetermined', modifier: 'medium', amount: 1, gram_weight: 118, is_fndds_default: 0 },
        { food_id: 1, measure_unit: 'undetermined', modifier: 'large', amount: 1, gram_weight: 140, is_fndds_default: 0 },
      ]),
    )
    expect(db.fnddsPortionGrams('1', 'small')).toBe(90)
    expect(db.fnddsPortionGrams('1', 'medium')).toBe(118)
    expect(db.fnddsPortionGrams('1', 'large')).toBe(140)
  })

  it('maps unit words at amount 1 to per_unit', async () => {
    const db = await loadFoodDb(
      fakeDb([{ food_id: 2, measure_unit: 'undetermined', modifier: 'slice', amount: 1, gram_weight: 28, is_fndds_default: 0 }]),
    )
    expect(db.fnddsPortionGrams('2', 'per_unit')).toBe(28)
  })

  it('never takes a multi-unit row as one unit: "3 pieces", 84 g, is 28 g a piece', async () => {
    const db = await loadFoodDb(
      fakeDb([{ food_id: 3, measure_unit: 'undetermined', modifier: 'piece', amount: 3, gram_weight: 84, is_fndds_default: 0 }]),
    )
    expect(db.fnddsPortionGrams('3', 'per_unit')).toBe(28)
  })

  it('a row for one piece at amount 1 beats one scaled from another amount', async () => {
    const db = await loadFoodDb(
      fakeDb([
        { food_id: 4, measure_unit: 'undetermined', modifier: 'pieces', amount: 4, gram_weight: 100, is_fndds_default: 0 },
        { food_id: 4, measure_unit: 'undetermined', modifier: 'piece', amount: 1, gram_weight: 30, is_fndds_default: 0 },
      ]),
    )
    expect(db.fnddsPortionGrams('4', 'per_unit')).toBe(30)
  })

  it('a "unit (yield from 1 lb ...)" or "cubic inch" row is never one piece', async () => {
    const db = await loadFoodDb(
      fakeDb([
        { food_id: 5, measure_unit: 'undetermined', modifier: 'unit (yield from 1 lb ready-to-cook chicken)', amount: 1, gram_weight: 52, is_fndds_default: 0 },
        { food_id: 5, measure_unit: 'undetermined', modifier: 'unit, cooked (yield from 1 lb raw meat)', amount: 1, gram_weight: 60, is_fndds_default: 0 },
        { food_id: 5, measure_unit: 'undetermined', modifier: 'cubic inch', amount: 1, gram_weight: 17, is_fndds_default: 0 },
      ]),
    )
    expect(db.fnddsPortionGrams('5', 'per_unit')).toBeNull()
  })

  it('a "piece (yield from 1 lb raw meat)" row is one piece only when no named piece exists', async () => {
    const piece = 'piece, cooked, excluding refuse (yield from 1 lb raw meat with refuse)'
    const db = await loadFoodDb(
      fakeDb([
        { food_id: 6, measure_unit: 'undetermined', modifier: 'oz', amount: 3, gram_weight: 85, is_fndds_default: 1 },
        { food_id: 6, measure_unit: 'undetermined', modifier: piece, amount: 1, gram_weight: 292, is_fndds_default: 0 },
        { food_id: 7, measure_unit: 'undetermined', modifier: piece, amount: 1, gram_weight: 292, is_fndds_default: 0 },
        { food_id: 7, measure_unit: 'undetermined', modifier: 'breast', amount: 0.5, gram_weight: 86, is_fndds_default: 0 },
      ]),
    )
    expect(db.fnddsPortionGrams('6', 'per_unit')).toBe(292)
    expect(db.fnddsPortionGrams('7', 'per_unit')).toBe(172)
  })

  it('a piece scaled from a fractional row is one piece only up to 300 g', async () => {
    const db = await loadFoodDb(
      fakeDb([{ food_id: 8, measure_unit: 'undetermined', modifier: 'fillet', amount: 0.5, gram_weight: 178, is_fndds_default: 0 }]),
    )
    expect(db.fnddsPortionGrams('8', 'per_unit')).toBeNull()
  })

  it('a steak weighed from its own raw piece is still one piece', async () => {
    const db = await loadFoodDb(
      fakeDb([
        { food_id: 7, measure_unit: 'undetermined', modifier: 'steak, excluding refuse (yield from 1 raw steak, with refuse, weighing 300 g)', amount: 1, gram_weight: 214, is_fndds_default: 0 },
      ]),
    )
    expect(db.fnddsPortionGrams('7', 'per_unit')).toBe(214)
  })

  it('falls back to the FNDDS default portion for medium, without overwriting a labeled one', async () => {
    const db = await loadFoodDb(
      fakeDb([
        { food_id: 4, measure_unit: 'undetermined', modifier: 'cup', amount: 1, gram_weight: 160, is_fndds_default: 1 },
        { food_id: 5, measure_unit: 'undetermined', modifier: 'medium', amount: 1, gram_weight: 118, is_fndds_default: 0 },
        { food_id: 5, measure_unit: 'undetermined', modifier: 'cup, sliced', amount: 1, gram_weight: 150, is_fndds_default: 1 },
      ]),
    )
    // Food 4 has no size word anywhere: the default row stands in for medium.
    expect(db.fnddsPortionGrams('4', 'medium')).toBe(160)
    // Food 5 has an explicit medium: the default must NOT clobber it.
    expect(db.fnddsPortionGrams('5', 'medium')).toBe(118)
  })

  it('never reads "extra small" / "extra large" as small / large', async () => {
    const db = await loadFoodDb(
      fakeDb([
        { food_id: 7, measure_unit: 'undetermined', modifier: 'extra small (less than 6" long)', amount: 1, gram_weight: 81, is_fndds_default: 0 },
        { food_id: 7, measure_unit: 'undetermined', modifier: 'small (6" to 6-7/8" long)', amount: 1, gram_weight: 101, is_fndds_default: 0 },
        { food_id: 7, measure_unit: 'undetermined', modifier: 'extra large (9" or longer)', amount: 1, gram_weight: 152, is_fndds_default: 0 },
        { food_id: 7, measure_unit: 'undetermined', modifier: 'large (8" to 8-7/8" long)', amount: 1, gram_weight: 136, is_fndds_default: 0 },
      ]),
    )
    expect(db.fnddsPortionGrams('7', 'small')).toBe(101)
    expect(db.fnddsPortionGrams('7', 'large')).toBe(136)
  })

  it('keeps volume defaults out of whole-item sizes (a medium egg is not a cup of chopped egg)', async () => {
    const db = await loadFoodDb(
      fakeDb([
        { food_id: 8, measure_unit: 'undetermined', modifier: 'cup, chopped', amount: 1, gram_weight: 136, is_fndds_default: 1 },
        { food_id: 8, measure_unit: 'undetermined', modifier: 'large', amount: 1, gram_weight: 50, is_fndds_default: 0 },
        { food_id: 9, measure_unit: 'undetermined', modifier: 'cup, large curd', amount: 1, gram_weight: 210, is_fndds_default: 0 },
      ]),
    )
    expect(db.fnddsPortionGrams('8', 'medium')).toBe(136) // a medium SERVING of egg salad, fine
    expect(db.fnddsPortionGrams('8', 'medium_whole')).toBeNull()
    expect(db.fnddsPortionGrams('8', 'large_whole')).toBe(50)
    expect(db.fnddsPortionGrams('8', 'per_unit')).toBe(50) // so "count:2" eggs = 100 g
    expect(db.fnddsPortionGrams('9', 'large')).toBeNull() // cottage cheese curd size is not an item size
  })

  it('maps household measures, per one measure, and ignores rows that only mention one', async () => {
    const db = await loadFoodDb(
      fakeDb([
        { food_id: 10, measure_unit: 'undetermined', modifier: 'cup', amount: 1, gram_weight: 158, is_fndds_default: 1 },
        { food_id: 11, measure_unit: 'undetermined', modifier: 'tablespoon', amount: 1, gram_weight: 13.5, is_fndds_default: 1 },
        { food_id: 11, measure_unit: 'undetermined', modifier: 'tsp', amount: 1, gram_weight: 4.5, is_fndds_default: 0 },
        { food_id: 12, measure_unit: 'cup', modifier: null, amount: 0.5, gram_weight: 129, is_fndds_default: 0 },
        { food_id: 13, measure_unit: 'undetermined', modifier: 'serving 1/2 cup', amount: 1, gram_weight: 120, is_fndds_default: 0 },
      ]),
    )
    expect(db.fnddsPortionGrams('10', 'cup')).toBe(158)
    expect(db.fnddsPortionGrams('11', 'tbsp')).toBe(13.5)
    expect(db.fnddsPortionGrams('11', 'tsp')).toBe(4.5)
    expect(db.fnddsPortionGrams('12', 'cup')).toBe(258) // half a cup weighed 129 g
    expect(db.fnddsPortionGrams('13', 'cup')).toBeNull()
  })

  it('maps cans, scoops and handfuls per one of them, from rows that start with the word', async () => {
    const db = await loadFoodDb(
      fakeDb([
        { food_id: 20, measure_unit: 'can', modifier: 'drained solids', amount: 1, gram_weight: 107, is_fndds_default: 1 },
        { food_id: 20, measure_unit: 'can', modifier: 'total can contents', amount: 1, gram_weight: 142, is_fndds_default: 0 },
        { food_id: 21, measure_unit: 'undetermined', modifier: 'scoop', amount: 3, gram_weight: 86, is_fndds_default: 1 },
        { food_id: 22, measure_unit: 'undetermined', modifier: 'handful', amount: 1, gram_weight: 28, is_fndds_default: 0 },
        { food_id: 23, measure_unit: 'undetermined', modifier: 'cantaloupe balls', amount: 1, gram_weight: 177, is_fndds_default: 0 },
      ]),
    )
    expect(db.fnddsPortionGrams('20', 'can')).toBe(107) // the first, most canonical can row
    expect(db.fnddsPortionGrams('21', 'scoop')).toBeCloseTo(86 / 3, 6)
    expect(db.fnddsPortionGrams('22', 'handful')).toBe(28)
    expect(db.fnddsPortionGrams('23', 'can')).toBeNull()
    expect(db.fnddsPortionGrams('20', 'scoop')).toBeNull()
  })

  it('returns null for foods and measures it cannot classify', async () => {
    const db = await loadFoodDb(
      fakeDb([{ food_id: 6, measure_unit: 'undetermined', modifier: 'oz', amount: 1, gram_weight: 28, is_fndds_default: 0 }]),
    )
    expect(db.fnddsPortionGrams('6', 'per_unit')).toBeNull()
    expect(db.fnddsPortionGrams('6', 'medium')).toBeNull()
    expect(db.fnddsPortionGrams('999', 'medium')).toBeNull()
  })
})

const DB_PATH = join(dirname(fileURLToPath(import.meta.url)), '../../assets/nutrition.db')

;(existsSync(DB_PATH) ? describe : describe.skip)('household units against the real corpus', () => {
  // Row ids and weights checked with sqlite3 against assets/nutrition.db.
  it('exposes the can, scoop and piece rows the corpus has, and no weight where it has none', async () => {
    const corpus = openNodeDb(DB_PATH, { readonly: true })
    try {
      const db = await loadFoodDb(corpus)
      expect(db.fnddsPortionGrams('62', 'can')).toBe(107) // Fish, tuna, light, canned in water, drained solids
      expect(db.fnddsPortionGrams('7782', 'can')).toBe(172) // Fish, tuna, white, canned in water
      expect(db.fnddsPortionGrams('5801', 'scoop')).toBeCloseTo(86 / 3, 6) // Whey protein powder isolate: 3 scoops, 86 g
      expect(db.fnddsPortionGrams('5804', 'scoop')).toBeNull() // Protein powder whey based: only a cup row
      // The corpus has no handful row for any food: almonds stay unweighed.
      expect(db.fnddsPortionGrams('3191', 'handful')).toBeNull() // Nuts, almonds
      // Chicken breast, roasted: "0.5 breast, bone and skin removed", 86 g, is one breast at 172 g;
      // its "unit (yield from 1 lb ready-to-cook chicken)", 52 g, is what a pound of chicken yields.
      expect(db.fnddsPortionGrams('4101', 'per_unit')).toBe(172)
      expect(db.fnddsPortionGrams('1258', 'per_unit')).toBe(292) // Top sirloin, broiled: "piece ... (yield from 1 lb raw meat ...)"
      expect(db.fnddsPortionGrams('7792', 'per_unit')).toBeNull() // Salmon: "0.5 fillet", 178 g, is a 356 g fillet: too big for one piece
    } finally {
      await corpus.close()
      _resetPortionCache()
    }
  })
})
