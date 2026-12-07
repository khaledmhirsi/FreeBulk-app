import { beforeEach, describe, expect, it } from 'vitest'
import { computeTrend, LB_PER_KG, trendSlopeLbPerWeek } from '@nutai/goals'
import { migrate, type DbAdapter } from '@nutai/db-adapter'
import { openMemoryDb } from '@nutai/db-adapter/node'
import { addDays, endOfLocalDay } from '../../data/today-core'
import { calorieWeek, dayHistoryCore } from '../training/progress-core'
import { lifetimeXp, loadHistoryCore, sumXp } from './progress-core'
import { dayNumber } from './quests-core'
import { weeklyReview } from './weekly-core'

let db: DbAdapter
const TODAY = '2026-11-27'
const at = (date: string, hour: number) => endOfLocalDay(date) - (24 - hour) * 3_600_000 + 1
const OPTS = { creatine: false, today: TODAY, nowMinute: 15 * 60, xpByDay: {} }
const w = (back: number, kg: number) => ({ day: dayNumber(addDays(TODAY, -back)), weightKg: kg })

beforeEach(async () => {
  db = openMemoryDb()
  await migrate(db, at(TODAY, 12))
  await db.run(
    `INSERT INTO goals (effective_from, goal_type, target_kcal, target_raw_kcal, protein_g, fat_g, carbs_g, bmr, tdee)
     VALUES (?, 'gain', 3000, 3000, 150, 80, 300, 1800, 2500)`,
    [at(addDays(TODAY, -60), 9)],
  )
})

/** One meal: `protein` g and `kcal` kcal. */
async function meal(back: number, protein: number, kcal: number) {
  const date = addDays(TODAY, -back)
  const m = await db.run(
    "INSERT INTO meals (logged_at, local_date, meal_slot, analysis_status, created_at) VALUES (?,?,'lunch','complete',?)",
    [at(date, 13), date, at(date, 13)],
  )
  await db.run(
    `INSERT INTO log_items (meal_id, matched_food_source, display_name, grams, gram_pathway, portion_source,
                            snap_energy_kcal, snap_protein_g, snap_fat_g, snap_carb_g, logged_at)
     VALUES (?, 'corpus', 'Food', 100, 'x', 'x', ?, ?, 5, 10, 1)`,
    [Number(m.lastInsertRowId), kcal, protein],
  )
}

describe('weeklyReview', () => {
  it('an empty week is calm and asks for one small thing', async () => {
    const r = weeklyReview(await loadHistoryCore(db), [], OPTS)
    expect(r).toMatchObject({ daysLogged: 0, proteinDays: 0, avgKcal: null, trendKgPerWeek: null, xpEarned: 0 })
    expect(r.headline).toBe('A fresh week. One log starts it.')
    expect(r.suggestion).toMatch(/one meal a day/)
    expect(r.pace?.status).toBe('unknown')
  })

  it('averages full days only and reads each against its own target', async () => {
    await meal(3, 100, 2000)
    await meal(2, 140, 3000)
    await meal(1, 150, 2800)
    await meal(0, 20, 300)
    const h = await loadHistoryCore(db)
    const r = weeklyReview(h, [], { ...OPTS, xpByDay: lifetimeXp(h, { ...OPTS, lessonsDone: {}, shown: {} }).byDay })
    expect(r.daysLogged).toBe(4)
    expect(r.proteinDays).toBe(1)
    expect(r.avgKcal).toBe(2600)
    expect(r.avgProtein_g).toBe(130)
    expect(r.kcalTarget).toBe(3000)
    expect(r.proteinTarget_g).toBe(150)
    expect(r.suggestion).toBe('You averaged 130 g of protein against a 150 g target. Next week, add one protein-first meal a day.')
    expect(r.xpEarned).toBeGreaterThan(0)
  })

  it('averages the same 7 days before today as the Progress tab', async () => {
    await meal(7, 100, 2000)
    await meal(1, 150, 3000)
    await meal(0, 20, 300)
    const r = weeklyReview(await loadHistoryCore(db), [], OPTS)
    const progress = calorieWeek(await dayHistoryCore(db, TODAY, 14), TODAY)
    expect(r.avgKcal).toBe(2500)
    expect(r.avgKcal).toBe(progress.avgKcal)
    expect(r.kcalTarget).toBe(progress.avgTargetKcal)
    expect(r.avgProtein_g).toBe(125)
  })

  it('celebrates a week of protein and reads the weight trend against the recommended range', async () => {
    for (let back = 6; back >= 1; back--) await meal(back, 150, 3000)
    // About 80 kg, weighed daily and rising 0.3 kg a week: inside 0.25 to 0.5 % per week.
    const weights = Array.from({ length: 42 }, (_, i) => w(42 - i, 79 + (i * 0.3) / 7))
    const r = weeklyReview(await loadHistoryCore(db), weights, OPTS)
    expect(r.headline).toBe('Protein target reached on 6 of 7 days.')
    // The same slope, over the same window, as the Progress tab's pace card.
    expect(r.trendKgPerWeek).toBe(trendSlopeLbPerWeek(computeTrend(weights))! / LB_PER_KG)
    expect(r.trendKgPerWeek).toBeGreaterThan(0.2)
    expect(r.trendKgPerWeek).toBeLessThan(0.4)
    expect(r.pace?.status).toBe('on_pace')
    expect(r.suggestion).toBe('Keep the same rhythm next week.')
  })

  it('needs a weigh-in this week before it reports a change', async () => {
    for (let back = 6; back >= 1; back--) await meal(back, 150, 3000)
    const r = weeklyReview(await loadHistoryCore(db), [w(30, 80), w(10, 81)], OPTS)
    expect(r.trendKgPerWeek).toBeNull()
    expect(r.suggestion).toMatch(/Weigh in twice/)
  })

  it('never uses guilt words', async () => {
    await meal(4, 10, 500)
    await meal(3, 10, 500)
    await meal(2, 10, 500)
    const r = weeklyReview(await loadHistoryCore(db), [w(8, 80), w(1, 78)], OPTS)
    expect(`${r.headline} ${r.suggestion}`).not.toMatch(/missed|failed|only|should have|behind|bad/i)
  })

  it('reports the XP the level bar counts for the same 7 days', async () => {
    await meal(20, 40, 900)
    for (const back of [3, 2, 1]) await meal(back, 150, 2800)
    await db.run('INSERT INTO weight_entries (local_date, weight_kg, logged_at) VALUES (?, 80, ?)', [addDays(TODAY, -2), at(addDays(TODAY, -2), 8)])
    const lessons = { 'protein-per-day': addDays(TODAY, -2), 'protein-per-meal': addDays(TODAY, -20) }
    const shown = lifetimeXp(await loadHistoryCore(db), { ...OPTS, lessonsDone: lessons, shown: {} }).byDay
    // A meal deleted after it was shown keeps its XP on the bar, so it stays in the week too.
    await db.run("DELETE FROM log_items WHERE meal_id = (SELECT id FROM meals WHERE local_date = ?)", [addDays(TODAY, -1)])
    await db.run('DELETE FROM meals WHERE local_date = ?', [addDays(TODAY, -1)])
    const h = await loadHistoryCore(db)
    const life = lifetimeXp(h, { ...OPTS, lessonsDone: lessons, shown })

    const r = weeklyReview(h, [], { ...OPTS, xpByDay: life.byDay })
    const perDay = Array.from({ length: 7 }, (_, i) => life.byDay[addDays(r.from, i)] ?? 0).reduce((a, b) => a + b, 0)
    expect(r.xpEarned).toBe(perDay)
    expect(r.xpEarned).toBe(sumXp(life.byDay, r.from, r.to))
    expect(r.xpEarned).toBeGreaterThan(0)
    // The bar is the same days plus the older one.
    expect(life.xp - r.xpEarned).toBe(life.byDay[addDays(TODAY, -20)])
  })
})
