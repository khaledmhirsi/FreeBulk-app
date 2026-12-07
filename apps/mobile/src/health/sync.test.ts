import { beforeEach, describe, expect, it, vi } from 'vitest'
import { migrate } from '@nutai/db-adapter'
import { openMemoryDb } from '@nutai/db-adapter/node'
import { HealthLeftoversError } from '../data/erase-core'
import { emitLogChanged } from '../data/events'
import { loadWrittenCore, saveWrittenCore } from './sync-core'

/** sync.ts against a real user schema and a stand-in Health store that keeps what it is handed. */

const h = openMemoryDb()
await migrate(h, 0)
let healthSync = true
vi.mock('../data/repo', () => ({
  db: async () => h,
  localDate: () => '2026-12-05',
  loadPreferences: async () => ({ healthSync }),
}))

const weights: { kg: number; version: number }[] = []
const mealsWritten: string[] = []
const mealsTried: string[] = []
const refused = new Set<string>()
/** Samples this app wrote that Health still holds. */
let held = 0
let deleteFails = false
vi.mock('./store', () => ({
  HEALTH_PLATFORM: true,
  writeMeal: async (m: { id: string }) => {
    mealsTried.push(m.id)
    if (refused.has(m.id)) return false
    mealsWritten.push(m.id)
    return true
  },
  deleteMeal: async () => true,
  deleteWeight: async () => true,
  writeWeight: async (w: { kg: number; version: number }) => (weights.push({ kg: w.kg, version: w.version }), true),
  // Like both stores: only what this app wrote, and here at most 200 a call.
  deleteAllWritten: async () => {
    if (deleteFails) return null
    const n = Math.min(200, held)
    held -= n
    return n
  },
}))

const { removeAllWrittenSamples, startHealthSync, syncDayToHealth } = await import('./sync')

beforeEach(async () => {
  healthSync = true
  deleteFails = false
  held = 0
  weights.length = 0
  mealsWritten.length = 0
  mealsTried.length = 0
  refused.clear()
  await h.run('DELETE FROM meals')
  await h.run('DELETE FROM settings')
  await h.run('DELETE FROM weight_entries')
})

describe('weigh-ins', () => {
  it('an Undo that puts back a weight logged at the same instant is written with a higher version, so Health ends on it', async () => {
    const stop = startHealthSync()
    const at = 1_764_000_000_000
    const log = async (kg: number) => {
      await h.run('INSERT OR REPLACE INTO weight_entries (local_date, weight_kg, logged_at) VALUES (?,?,?)', ['2026-12-05', kg, at])
      emitLogChanged('weight')
      await vi.waitFor(() => expect(weights.at(-1)?.kg).toBe(kg))
    }
    await log(81)
    await log(80.2) // Undo: the earlier value, the same `at`
    stop()
    expect(weights.map((w) => w.kg)).toEqual([81, 80.2])
    expect(weights[1]!.version).toBeGreaterThan(weights[0]!.version)
  })
})

describe('meals', () => {
  const meal = async (id: number) => {
    await h.run(
      `INSERT INTO meals (id, logged_at, local_date, meal_slot, portion_eaten_fraction, analysis_status, created_at) VALUES (?,?,'2026-12-05','lunch',1,'complete',0)`,
      [id, 1000 + id],
    )
    await h.run(
      `INSERT INTO log_items (meal_id, matched_food_source, display_name, grams, gram_pathway, portion_source,
                              snap_energy_kcal, snap_protein_g, snap_fat_g, snap_carb_g, logged_at)
       VALUES (?, 'corpus', 'Rice', 100, 'x', 'x', 130, 3, 0, 28, 0)`,
      [id],
    )
  }

  it('a meal Health refuses does not hold back the meals after it, on this run or the next', async () => {
    for (const id of [1, 2, 3]) await meal(id)
    refused.add('2')
    await syncDayToHealth('2026-12-05')
    expect(mealsWritten).toEqual(['1', '3'])
    expect(Object.keys(await loadWrittenCore(h)).sort()).toEqual(['1', '3'])
    // Next run the refused meal is the oldest one waiting: the new meal after it still goes.
    await meal(4)
    await syncDayToHealth('2026-12-05')
    expect(mealsWritten).toEqual(['1', '3', '4'])
  })

  it('when nothing can be written (no permission) the run gives up after three tries', async () => {
    for (const id of [1, 2, 3, 4, 5]) {
      await meal(id)
      refused.add(String(id))
    }
    await syncDayToHealth('2026-12-05')
    expect(mealsTried).toEqual(['1', '2', '3'])
    expect(mealsWritten).toEqual([])
  })
})

describe('Erase Everything', () => {
  it('removes every sample the app wrote, past the 500 meals the ledger remembers', async () => {
    const written = Object.fromEntries(Array.from({ length: 620 }, (_, i) => [String(i + 1), 'fp']))
    await saveWrittenCore(h, written)
    expect(Object.keys(await loadWrittenCore(h))).toHaveLength(500)
    held = 620
    await removeAllWrittenSamples()
    expect(held).toBe(0)
  })

  it('says so when Health would not delete, and when it never ran dry', async () => {
    await saveWrittenCore(h, { '1': 'fp' })
    held = 3
    deleteFails = true
    await expect(removeAllWrittenSamples()).rejects.toBeInstanceOf(HealthLeftoversError)
    deleteFails = false
    held = Number.POSITIVE_INFINITY
    await expect(removeAllWrittenSamples()).rejects.toBeInstanceOf(HealthLeftoversError)
  })

  it('a phone that never used Health is not told about leftovers when Health refuses', async () => {
    healthSync = false
    deleteFails = true
    await expect(removeAllWrittenSamples()).resolves.toBeUndefined()
  })
})
