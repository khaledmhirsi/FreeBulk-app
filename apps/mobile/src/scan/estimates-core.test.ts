import { beforeEach, describe, expect, it } from 'vitest'
import { migrate, type DbAdapter } from '@nutai/db-adapter'
import { openMemoryDb } from '@nutai/db-adapter/node'
import { countEstimates, estimateReason, estimatesForDayCore, isEstimateItem, itemTrustForMealCore } from './estimates-core'

describe('what counts as an estimate', () => {
  it('an unmatched AI estimate counts, whatever its range', () => {
    expect(isEstimateItem({ isEstimate: true, bandHalfPct: 0 })).toBe(true)
  })

  it('a matched item counts only when its range was wide enough to show', () => {
    expect(isEstimateItem({ isEstimate: false, bandHalfPct: 0.25 })).toBe(true)
    expect(isEstimateItem({ isEstimate: false, bandHalfPct: 0.05 })).toBe(false)
  })

  it('a barcode, a label, or a searched food with no range does not count', () => {
    expect(countEstimates([
      { isEstimate: false, bandHalfPct: 0.02 },
      { isEstimate: false, bandHalfPct: null },
      { isEstimate: false, bandHalfPct: 0 },
    ])).toBe(0)
  })
})

describe('estimateReason: one rule for Home and the meal screen', () => {
  const db = { isEstimate: false, bandHalfPct: 0.375, gramPathway: 'fndds_standard_portion' }

  it('names why an item is an estimate', () => {
    expect(estimateReason({ isEstimate: true, bandHalfPct: 0.5, gramPathway: 'model_guess' })).toBe('AI estimate')
    expect(estimateReason(db)).toBe('portion estimated')
    expect(estimateReason({ ...db, bandHalfPct: 0.59, assumptions: [{ type: 'generic_restaurant' }] })).toBe('generic restaurant item')
    expect(estimateReason({ isEstimate: true, bandHalfPct: null, gramPathway: 'user_edited', portionSource: 'manual_custom' })).toBe('your estimate')
  })

  it('a database food whose grams the user typed is no longer an estimate', () => {
    expect(estimateReason({ ...db, gramPathway: 'user_edited' })).toBeNull()
    expect(isEstimateItem({ ...db, gramPathway: 'user_edited' })).toBe(false)
  })

  it('editing grams does not make a model guess or a generic restaurant recipe exact', () => {
    expect(estimateReason({ isEstimate: true, bandHalfPct: 0.5, gramPathway: 'user_edited' })).toBe('AI estimate')
    expect(estimateReason({ ...db, gramPathway: 'user_edited', assumptions: [{ type: 'generic_restaurant' }] })).toBe('generic restaurant item')
  })

  it('no range and no guess: not an estimate', () => {
    expect(estimateReason({ isEstimate: false, bandHalfPct: 0.02, gramPathway: 'packaged_exact' })).toBeNull()
    expect(estimateReason({ isEstimate: false, bandHalfPct: null })).toBeNull()
  })
})

describe('estimatesForDayCore', () => {
  let db: DbAdapter
  const NOW = Date.UTC(2026, 10, 27, 12)

  async function meal(
    date: string,
    status: string,
    items: Array<[isEstimate: number, band: number | null, pathway?: string, assumptions?: string]>,
  ) {
    const m = await db.run(
      `INSERT INTO meals (logged_at, local_date, meal_slot, analysis_status, created_at) VALUES (?,?,?,?,?)`,
      [NOW, date, 'lunch', status, NOW],
    )
    for (const [isEstimate, band, pathway = 'x', assumptions = '[]'] of items) {
      await db.run(
        `INSERT INTO log_items (meal_id, matched_food_source, display_name, grams, gram_pathway, portion_source,
                                snap_energy_kcal, snap_protein_g, snap_fat_g, snap_carb_g, is_estimate, band_half_pct,
                                assumptions_json, logged_at)
         VALUES (?, 'corpus', 'Food', 100, ?, 'db_search', 100, 10, 5, 10, ?, ?, ?, ?)`,
        [Number(m.lastInsertRowId), pathway, isEstimate, band, assumptions, NOW],
      )
    }
    return Number(m.lastInsertRowId)
  }

  beforeEach(async () => {
    db = openMemoryDb()
    await db.exec('PRAGMA foreign_keys = ON;')
    await migrate(db, NOW)
  })

  it('counts the estimates in the meals that make up the day total, and nothing else', async () => {
    await meal('2026-11-27', 'complete', [[1, 0.5], [0, 0.3], [0, 0.02], [0, null]])
    await meal('2026-11-27', 'analyzing', [[1, 0.5]]) // a pending draft is not in the total
    await meal('2026-11-26', 'complete', [[1, 0.5]]) // another day
    expect(await estimatesForDayCore(db, '2026-11-27')).toBe(2)
    expect(await estimatesForDayCore(db, '2026-11-25')).toBe(0)
  })

  it('a fast meal logged at the suggested grams counts until the user types the grams', async () => {
    await meal('2026-11-27', 'complete', [[0, 0.375, 'fndds_standard_portion'], [0, 0.375, 'user_edited']])
    expect(await estimatesForDayCore(db, '2026-11-27')).toBe(1)
  })

  it('itemTrustForMealCore gives the meal screen the same reason and range per item', async () => {
    const id = await meal('2026-11-27', 'complete', [
      [0, 0.375, 'fndds_standard_portion'],
      [0, 0.375, 'user_edited'],
      [0, 0.59, 'fndds_standard_portion', JSON.stringify([{ type: 'generic_restaurant', userConfirmed: false }])],
    ])
    const trust = [...(await itemTrustForMealCore(db, id)).values()]
    expect(trust).toEqual([
      { reason: 'portion estimated', bandHalfPct: 0.375 },
      { reason: null, bandHalfPct: 0.375 },
      { reason: 'generic restaurant item', bandHalfPct: 0.59 },
    ])
  })
})
