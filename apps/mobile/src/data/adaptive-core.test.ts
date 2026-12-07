import { beforeEach, describe, expect, it } from 'vitest'
import { migrate, type DbAdapter } from '@nutai/db-adapter'
import { openMemoryDb } from '@nutai/db-adapter/node'
import { runAdaptiveCore } from './adaptive-core'
import { setAdaptiveCore } from '../onboarding/replan-core'
import { addDays } from './today-core'

let db: DbAdapter

const DAY = 86_400_000
const START = new Date(2026, 8, 1, 9).getTime() // Sep 1, 09:00 local
const at = (day: number, hour = 9) => START + day * DAY + (hour - 9) * 3_600_000
const date = (day: number) => addDays('2026-09-01', day)

beforeEach(async () => {
  db = openMemoryDb()
  await db.exec('PRAGMA foreign_keys = ON;')
  await migrate(db, START)
  await db.run(`INSERT INTO user_profile (id, sex, units, created_at) VALUES (1, 'male', 'metric', 0)`)
})

/** Onboarding row: TDEE 2500, a 500 kcal/day cut → target 2000. BMR 1300 → floor 1560, out of the way. */
async function onboard(opts: { tdee?: number; target?: number; bmr?: number; protein?: number; fat?: number } = {}) {
  const tdee = opts.tdee ?? 2500
  const target = opts.target ?? 2000
  await db.run(
    `INSERT INTO goals (effective_from, goal_type, target_kcal, target_raw_kcal, protein_g, fat_g, carbs_g, bmr, tdee, adaptive)
     VALUES (?, 'lose', ?, ?, ?, ?, 200, ?, ?, 1)`,
    [START, target, target, opts.protein ?? 160, opts.fat ?? 60, opts.bmr ?? 1300, tdee],
  )
}

/** `days` complete days eating `kcal`, weight falling `lbPerWeek`. */
async function history(days: number, kcal: number, lbPerWeek: number) {
  for (let d = 0; d < days; d++) {
    const kg = 90 - (lbPerWeek / 2.20462 / 7) * d
    await db.run('INSERT INTO weight_entries (local_date, weight_kg, logged_at) VALUES (?,?,?)', [date(d), kg, at(d)])
    for (const [slot, hour, share] of [['breakfast', 8, 0.4], ['dinner', 19, 0.6]] as const) {
      const m = await db.run(
        `INSERT INTO meals (logged_at, local_date, meal_slot, analysis_status, created_at) VALUES (?,?,?, 'complete', ?)`,
        [at(d, hour), date(d), slot, at(d, hour)],
      )
      await db.run(
        `INSERT INTO log_items (meal_id, matched_food_source, display_name, grams, gram_pathway, portion_source,
                                snap_energy_kcal, snap_protein_g, snap_fat_g, snap_carb_g, logged_at)
         VALUES (?, 'corpus', 'Food', ?, 'x', 'x', 100, 10, 3, 10, ?)`,
        [Number(m.lastInsertRowId), kcal * share, at(d, hour)],
      )
    }
  }
}

const latestGoal = () =>
  db.get<{ target_kcal: number; tdee: number }>('SELECT target_kcal, tdee FROM goals ORDER BY effective_from DESC, id DESC LIMIT 1')

describe('runAdaptiveCore', () => {
  it('keeps a working cut a cut: eating 2000 and losing 1 lb/week leaves the 2000 target alone', async () => {
    await onboard()
    await history(28, 2000, 1)
    const out = await runAdaptiveCore(db, at(28))
    expect(out.ran).toBe(true)
    expect(out.surfaced).toBe(false)
    expect((await latestGoal())!.target_kcal).toBe(2000)
  })

  it('lowers the target when real expenditure is lower than estimated — and keeps the deficit', async () => {
    await onboard()
    // Eating 2000 but losing only 0.2 lb/week → expenditure ≈ 2100, not 2500.
    await history(28, 2000, 0.2)
    // Several daily runs, as a user opening the app every day would produce.
    for (let d = 28; d < 36; d++) await runAdaptiveCore(db, at(d))
    const g = (await latestGoal())!
    expect(g.target_kcal).toBeLessThan(2000)
    // Target sits ~500 below the learned expenditure: the plan's deficit survived.
    expect(Math.round(g.tdee - g.target_kcal)).toBe(500)
  })

  it('keeps the protein and fat the user chose when the target moves, re-solving only carbs', async () => {
    // 172 g protein is a hand-picked g/kg preset, not what computeMacros would give at 90 kg.
    await onboard({ protein: 172, fat: 61 })
    await history(28, 2000, 0.2)
    for (let d = 28; d < 36; d++) await runAdaptiveCore(db, at(d))
    const g = (await db.get<{ target_kcal: number; protein_g: number; fat_g: number; carbs_g: number }>(
      'SELECT target_kcal, protein_g, fat_g, carbs_g FROM goals ORDER BY effective_from DESC, id DESC LIMIT 1',
    ))!
    expect(g.target_kcal).toBeLessThan(2000)
    expect(g.protein_g).toBe(172)
    expect(g.fat_g).toBe(61)
    expect(g.carbs_g).toBe((Math.round(g.target_kcal) - 4 * 172 - 9 * 61) / 4)
  })

  it('falls back to the standard split when the kept protein and fat alone exceed the new target', async () => {
    await onboard({ protein: 300, fat: 150 }) // 2550 kcal before any carbs
    await history(28, 2000, 0.2)
    for (let d = 28; d < 36; d++) await runAdaptiveCore(db, at(d))
    const g = (await db.get<{ target_kcal: number; protein_g: number; fat_g: number; carbs_g: number }>(
      'SELECT target_kcal, protein_g, fat_g, carbs_g FROM goals ORDER BY effective_from DESC, id DESC LIMIT 1',
    ))!
    expect(g.target_kcal).toBeLessThan(2000)
    expect(g.protein_g).toBeLessThan(300)
    expect(4 * g.protein_g + 9 * g.fat_g).toBeLessThanOrEqual(Math.round(g.target_kcal))
  })

  it('a second run the same day repeats the outcome and says it is a repeat', async () => {
    await onboard()
    await history(28, 2000, 0.2)
    const first = await runAdaptiveCore(db, at(28))
    expect(first.surfaced).toBe(true)
    expect(first.repeated).toBeUndefined()
    const goals = async () => (await db.get<{ n: number }>('SELECT COUNT(*) AS n FROM goals'))!.n
    const before = await goals()
    const again = await runAdaptiveCore(db, at(28) + 60_000)
    expect(again).toMatchObject({ surfaced: true, newKcal: first.newKcal, repeated: true })
    expect(await goals()).toBe(before)
  })

  it('a protein-only edit does not restart the weekly clock', async () => {
    await onboard()
    await history(28, 2000, 0.2)
    // Day 27: Edit Goals saves a new row with the same target and a new protein.
    await db.run(
      `INSERT INTO goals (effective_from, goal_type, target_kcal, target_raw_kcal, protein_g, fat_g, carbs_g, bmr, tdee, adaptive)
       VALUES (?, 'lose', 2000, 2000, 180, 60, 180, 1300, 2500, 1)`,
      [at(27)],
    )
    const out = await runAdaptiveCore(db, at(28))
    expect(out.surfaced).toBe(true)
    const g = (await db.get<{ target_kcal: number; protein_g: number }>(
      'SELECT target_kcal, protein_g FROM goals ORDER BY effective_from DESC, id DESC LIMIT 1',
    ))!
    expect(g.target_kcal).toBeLessThan(2000)
    expect(g.protein_g).toBe(180)
  })

  it('gain, lose, gain: adapts from the latest gain phase, never an earlier one', async () => {
    const phase = (day: number, type: string, target: number, tdee: number, protein: number) =>
      db.run(
        `INSERT INTO goals (effective_from, goal_type, target_kcal, target_raw_kcal, protein_g, fat_g, carbs_g, bmr, tdee, adaptive)
         VALUES (?, ?, ?, ?, ?, 60, 200, 1300, ?, 1)`,
        [at(day), type, target, target, protein, tdee],
      )
    await phase(-60, 'gain', 2800, 2500, 150) // old gain: +300
    await phase(-30, 'lose', 2000, 2500, 170) // cut: -500
    await phase(0, 'gain', 2750, 2500, 165) // new gain: +250
    await history(28, 2000, 0.2) // expenditure well below 2500
    for (let d = 28; d < 36; d++) await runAdaptiveCore(db, at(d))
    const g = (await db.get<{ goal_type: string; target_kcal: number; tdee: number; protein_g: number }>(
      'SELECT goal_type, target_kcal, tdee, protein_g FROM goals ORDER BY effective_from DESC, id DESC LIMIT 1',
    ))!
    expect(g.goal_type).toBe('gain')
    expect(Math.round(g.target_kcal - g.tdee)).toBe(250)
    expect(g.protein_g).toBe(165)
  })

  it('a same-goal pace change (gain +250 → Change Goal gain +500) keeps the new +500', async () => {
    const plan = (day: number, target: number, rate: number) =>
      db.run(
        `INSERT INTO goals (effective_from, goal_type, rate_lb_per_week, target_kcal, target_raw_kcal, protein_g, fat_g, carbs_g, bmr, tdee, adaptive)
         VALUES (?, 'gain', ?, ?, ?, 160, 60, 200, 1300, 2500, 1)`,
        [at(day), rate, target, target],
      )
    await plan(0, 2750, 0.5) // onboarding: +250
    await plan(20, 3000, 1) // Change Goal, same type: +500
    await history(28, 2000, 0.2) // expenditure well below 2500, so the loop moves the target
    const out = await runAdaptiveCore(db, at(28))
    expect(out.surfaced).toBe(true)
    const g = (await db.get<{ target_kcal: number; tdee: number }>(
      'SELECT target_kcal, tdee FROM goals ORDER BY effective_from DESC, id DESC LIMIT 1',
    ))!
    expect(Math.round(g.target_kcal - g.tdee)).toBe(500)
  })

  it('hand edit (adapting off) then adapting back on: adjusts from the current target with the phase plan offset', async () => {
    await db.run(
      `INSERT INTO goals (effective_from, goal_type, rate_lb_per_week, target_kcal, target_raw_kcal, protein_g, fat_g, carbs_g, bmr, tdee, adaptive)
       VALUES (?, 'gain', 0.5, 2750, 2750, 160, 60, 200, 1300, 2500, 1)`,
      [at(0)],
    ) // plan: +250
    await db.run(
      `INSERT INTO goals (effective_from, goal_type, target_kcal, target_raw_kcal, protein_g, fat_g, carbs_g, bmr, tdee, adaptive)
       VALUES (?, 'gain', 3200, 3200, 160, 60, 300, 1300, 2500, 0)`,
      [at(10)],
    ) // hand edit, adapting off
    await setAdaptiveCore(db, true, at(26)) // toggle on: same target, no pace
    await history(28, 2000, 0.2)
    const out = await runAdaptiveCore(db, at(28))
    expect(out.ran).toBe(true)
    expect(out.previousKcal).toBe(3200)
    expect(out.surfaced).toBe(true) // the toggle did not restart the weekly clock
    const g = (await db.get<{ target_kcal: number; tdee: number }>(
      'SELECT target_kcal, tdee FROM goals ORDER BY effective_from DESC, id DESC LIMIT 1',
    ))!
    expect(Math.round(g.target_kcal - g.tdee)).toBe(250)
  })

  it('a phase change is not undone by the next adaptive run', async () => {
    await onboard()
    await history(28, 2000, 0.2)
    // Day 27: the user switches to maintain at a target they chose.
    await db.run(
      `INSERT INTO goals (effective_from, goal_type, target_kcal, target_raw_kcal, protein_g, fat_g, carbs_g, bmr, tdee, adaptive)
       VALUES (?, 'maintain', 2500, 2500, 160, 70, 300, 1300, 2500, 1)`,
      [at(27)],
    )
    const out = await runAdaptiveCore(db, at(28))
    expect(out.surfaced).toBe(false)
    expect(await db.get('SELECT goal_type, target_kcal FROM goals ORDER BY effective_from DESC, id DESC LIMIT 1')).toEqual({
      goal_type: 'maintain', target_kcal: 2500,
    })
  })

  it('learns at most once a day, however often Home is opened', async () => {
    await onboard()
    await history(28, 2000, 0.2)
    await runAdaptiveCore(db, at(28, 10))
    const second = await runAdaptiveCore(db, at(28, 11))
    // Same day: no second learn, but the user still sees what today's check found.
    expect(second.reason).not.toMatch(/already/i)
    const count = await db.get<{ value: string }>(`SELECT value FROM settings WHERE key = 'adaptive.updateCount'`)
    expect(count!.value).toBe('1')
  })

  it('changes the target at most once a week', async () => {
    await onboard()
    await history(28, 2000, 0.2)
    for (let d = 28; d < 36; d++) await runAdaptiveCore(db, at(d))
    const rows = await db.all<{ effective_from: number }>('SELECT effective_from FROM goals ORDER BY effective_from')
    for (let i = 1; i < rows.length; i++) {
      expect(rows[i]!.effective_from - rows[i - 1]!.effective_from).toBeGreaterThanOrEqual(7 * DAY)
    }
  })

  it('never goes below the safety floor', async () => {
    // BMR 1700 → floor max(1500, 2040) = 2040 for this profile.
    await onboard({ tdee: 2300, target: 2040, bmr: 1700 })
    await history(28, 2000, 0)
    for (let d = 28; d < 50; d++) await runAdaptiveCore(db, at(d))
    expect((await latestGoal())!.target_kcal).toBeGreaterThanOrEqual(2040)
  })

  it('recovers the plan offset even after rows written by the old loop', async () => {
    await onboard()
    // A row the first version wrote: target = its TDEE estimate, offset lost.
    await db.run(
      `INSERT INTO goals (effective_from, goal_type, target_kcal, target_raw_kcal, protein_g, fat_g, carbs_g, bmr, tdee, adaptive)
       VALUES (?, 'lose', 2400, 2400, 160, 60, 200, 1700, 2500, 1)`,
      [START + DAY],
    )
    await history(28, 2000, 1)
    await runAdaptiveCore(db, at(28))
    // Back to a real cut (~2000), not left at the old loop's 2400.
    expect((await latestGoal())!.target_kcal).toBeLessThan(2100)
  })

  it('does nothing for a hand-set target', async () => {
    await db.run(
      `INSERT INTO goals (effective_from, goal_type, target_kcal, target_raw_kcal, protein_g, fat_g, carbs_g, bmr, tdee, adaptive)
       VALUES (?, 'lose', 1800, 1800, 150, 60, 180, 1700, 2500, 0)`,
      [START],
    )
    await history(28, 2000, 0.2)
    expect((await runAdaptiveCore(db, at(28))).ran).toBe(false)
  })
})
