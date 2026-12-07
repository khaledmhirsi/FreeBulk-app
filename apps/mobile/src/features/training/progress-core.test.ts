import { beforeEach, describe, expect, it } from 'vitest'
import { migrate, type DbAdapter } from '@nutai/db-adapter'
import { openMemoryDb } from '@nutai/db-adapter/node'
import { addDays, endOfLocalDay } from '../../data/today-core'
import { calorieWeek, dayHistoryCore, proteinConsistency } from './progress-core'
import { TRAINING_KEYS, trainingDayCore } from './training-core'
import { heroMeters } from '../home/hero-core'

let db: DbAdapter

const TODAY = '2026-11-27'
const day = (back: number) => addDays(TODAY, -back)
const noon = (date: string) => endOfLocalDay(date) - 12 * 3_600_000

beforeEach(async () => {
  db = openMemoryDb()
  await db.exec('PRAGMA foreign_keys = ON;')
  await migrate(db, 0)
})

async function goal(effectiveFrom: number, targetKcal: number, protein_g: number, adaptive = 1, rate: number | null = null) {
  await db.run(
    `INSERT INTO goals (effective_from, goal_type, rate_lb_per_week, target_kcal, target_raw_kcal, protein_g, fat_g, carbs_g, bmr, tdee, adaptive)
     VALUES (?, 'gain', ?, ?, ?, ?, 80, 300, 1800, 2500, ?)`,
    [effectiveFrom, rate, targetKcal, targetKcal, protein_g, adaptive],
  )
}

/** One meal: `grams` of a food with 200 kcal and 20 g protein per 100 g. */
async function meal(date: string, grams: number, status = 'complete') {
  const t = noon(date)
  const m = await db.run(
    `INSERT INTO meals (logged_at, local_date, meal_slot, analysis_status, created_at) VALUES (?,?,'lunch',?,?)`,
    [t, date, status, t],
  )
  await db.run(
    `INSERT INTO log_items (meal_id, matched_food_source, display_name, grams, gram_pathway, portion_source,
                            snap_energy_kcal, snap_protein_g, snap_fat_g, snap_carb_g, logged_at)
     VALUES (?, 'corpus', 'Food', ?, 'x', 'x', 200, 20, 5, 10, ?)`,
    [Number(m.lastInsertRowId), grams, t],
  )
}

describe('dayHistoryCore', () => {
  it('returns every day oldest first, with unlogged days marked rather than zero-filled as logged', async () => {
    await goal(0, 2800, 160)
    await meal(day(2), 800)
    await meal(day(2), 200, 'analyzing') // a pending scan adds nothing
    const h = await dayHistoryCore(db, TODAY, 14)
    expect(h).toHaveLength(14)
    expect(h[0]!.date).toBe(day(13))
    expect(h[13]!.date).toBe(TODAY)
    expect(h[11]).toMatchObject({ date: day(2), logged: true, kcal: 1600, protein_g: 160, targetProtein_g: 160 })
    expect(h[12]).toMatchObject({ logged: false, kcal: 0, protein_g: 0 })
  })

  it('reads each day against the goal in force that day', async () => {
    await goal(0, 2800, 160)
    await goal(noon(day(3)), 3000, 180)
    const h = await dayHistoryCore(db, TODAY, 7)
    expect(h.find((d) => d.date === day(4))).toMatchObject({ targetKcal: 2800, targetProtein_g: 160 })
    expect(h.find((d) => d.date === day(3))).toMatchObject({ targetKcal: 3000, targetProtein_g: 180 })
  })

  it('has no target for days before the first goal', async () => {
    await goal(noon(day(1)), 2800, 160)
    const h = await dayHistoryCore(db, TODAY, 3)
    expect(h[0]).toMatchObject({ date: day(2), targetKcal: null, targetProtein_g: null })
  })
})

describe('proteinConsistency', () => {
  it('counts reached days out of logged days, leaving unlogged days out', async () => {
    await goal(0, 2800, 160)
    await meal(day(1), 800) // 160 g: reached
    await meal(day(2), 500) // 100 g
    await meal(day(3), 900) // 180 g: reached
    const h = await dayHistoryCore(db, TODAY, 14)
    expect(proteinConsistency(h, TODAY)).toEqual({ reached: 2, counted: 3 })
  })

  it('agrees with the Home hero on what reached means: 149.6 of 150 is reached, 146 of 150 is not', () => {
    for (const [eaten, hit] of [[149.6, true], [146, false]] as const) {
      const d = { date: day(1), kcal: 2000, protein_g: eaten, logged: true, targetKcal: 2800, targetProtein_g: 150 }
      const hero = heroMeters({ goalType: 'gain', emphasis: 'protein', isToday: false, kcal: 2000, targetKcal: 2800, protein_g: eaten, proteinTarget_g: 150 })
      const protein = [hero.lead, hero.second].find((m) => m.key === 'protein')!
      expect(protein.reached).toBe(hit)
      expect(proteinConsistency([d], TODAY)).toEqual({ reached: hit ? 1 : 0, counted: 1 })
    }
  })

  it('counts today only once it has reached the target', async () => {
    await goal(0, 2800, 160)
    await meal(day(1), 800)
    await meal(TODAY, 300)
    expect(proteinConsistency(await dayHistoryCore(db, TODAY, 14), TODAY)).toEqual({ reached: 1, counted: 1 })
    await meal(TODAY, 500)
    expect(proteinConsistency(await dayHistoryCore(db, TODAY, 14), TODAY)).toEqual({ reached: 2, counted: 2 })
  })
})

describe('calorieWeek', () => {
  it('averages the logged days of the 7 days before today', async () => {
    await goal(0, 2800, 160)
    await meal(TODAY, 100) // today is not over: excluded
    await meal(day(1), 1500) // 3000 kcal
    await meal(day(7), 1300) // 2600 kcal
    await meal(day(8), 50) // outside the window
    const w = calorieWeek(await dayHistoryCore(db, TODAY, 14), TODAY)
    expect(w).toEqual({ avgKcal: 2800, avgTargetKcal: 2800, loggedDays: 2 })
  })

  it('with "eat more on training days" on, a full week averages to the base target the average is read against', async () => {
    await goal(0, 2800, 160)
    await db.run('INSERT INTO settings (key, value) VALUES (?, ?), (?, ?)', [TRAINING_KEYS.weekdays, '1,3,5', TRAINING_KEYS.eatMore, '1'])
    const week = Array.from({ length: 7 }, (_, i) => day(i + 1))
    for (const d of week) await meal(d, 1400)
    const shifted = await Promise.all(week.map(async (d) => (await trainingDayCore(db, d)).adjustedKcal!))
    expect(new Set(shifted).size).toBe(2) // the per-day targets really do move
    const avgShifted = shifted.reduce((a, b) => a + b, 0) / 7
    expect(Math.abs(avgShifted - calorieWeek(await dayHistoryCore(db, TODAY, 14), TODAY).avgTargetKcal!)).toBeLessThanOrEqual(1)
  })

  it('claims nothing when nothing was logged', async () => {
    await goal(0, 2800, 160)
    expect(calorieWeek(await dayHistoryCore(db, TODAY, 14), TODAY)).toEqual({ avgKcal: null, avgTargetKcal: null, loggedDays: 0 })
  })
})
