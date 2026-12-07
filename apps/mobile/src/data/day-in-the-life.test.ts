import { existsSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { kcalReached, proteinReached } from '@nutai/goals'
import { migrate, USER_SCHEMA_VERSION, type DbAdapter } from '@nutai/db-adapter'
import { openMemoryDb, openNodeDb } from '@nutai/db-adapter/node'
import { PROVIDER_MODELS } from '@nutai/prompt'
import type { ScoredCandidate } from '@nutai/resolver'
import { nextUp } from '../features/coach/next-up-core'
import { dayOf, dayXp, loadHistoryCore, consistencyOf } from '../features/game/progress-core'
import { proteinTargetReached } from '../features/game/quests-core'
import { heroMeters } from '../features/home/hero-core'
import { kcalBlock, proteinBlock } from '../widgets/snapshot-core'
import { buildBackupPayload, importBackupPayload, type BackupPayload } from './backup-core'
import { BACKUPS_DIR, ERASE_PLAN, MEALS_DIR } from './erase-core'
import { resolveSelection } from './food-search-select'
import { logManualFood } from './manual-food'
import { deleteMealCore, quickAddCore, restoreItemGramsCore, restoreMealCore, setItemGramsCore } from './meals-core'
import { addDays, dayTotalsCore, type DayTotals } from './today-core'
import { runAdaptiveCore } from './adaptive-core'
import { pacePresets, replan, startPhaseCore } from '../onboarding/replan-core'

/**
 * A lifter's day across the pure cores, against the real corpus and a real
 * user schema. The point is agreement: every surface reads the same totals and
 * gives the same reached answer. Not covered here (no Node-importable core):
 * onboarding persistence and the coach's log-a-fast-meal write (features/coach/coach.ts
 * goes through repo.ts), Change Goal + adaptive, weekly review XP.
 */
const DB_PATH = join(dirname(fileURLToPath(import.meta.url)), '../../assets/nutrition.db')
const maybe = existsSync(DB_PATH) ? describe : describe.skip

const TODAY = '2026-11-27'
const at = (day: number, hour: number) => new Date(2026, 10, day, hour).getTime()
const GOAL = { kcal: 3000, protein_g: 160, carbs_g: 380, fat_g: 80 }

let corpus: DbAdapter
let db: DbAdapter

function candidate(foodId: number, name: string, energyKcal: number): ScoredCandidate {
  return {
    foodId: String(foodId), name, brand: null, category: null, prepFacet: null, basisConfidence: 'high',
    servingSizeG: null, energyKcal, popularityRank: null, completenessScore: 1, rawBm25: -1, score: 0.9, breakdown: {},
  }
}

async function corpusFood(like: string) {
  const row = await corpus.get<{ id: number; name: string; energy_kcal: number; protein_g: number }>(
    'SELECT id, name, energy_kcal, protein_g FROM foods WHERE name LIKE ? AND protein_g > 15 ORDER BY id LIMIT 1',
    [like],
  )
  if (!row) throw new Error(`no corpus row for ${like}`)
  return row
}

/** What every surface says for these totals. */
function surfaces(t: DayTotals) {
  const remaining = { kcal: GOAL.kcal - t.kcal, protein_g: GOAL.protein_g - t.protein_g, carbs_g: GOAL.carbs_g - t.carbs_g, fat_g: GOAL.fat_g - t.fat_g }
  const coach = nextUp({ remaining, target: GOAL, hour: 20, usualSlots: [], loggedSlotsToday: [], goal: 'gain', candidates: [] })
  const hero = heroMeters({ goalType: 'gain', emphasis: 'protein', isToday: true, kcal: t.kcal, targetKcal: GOAL.kcal, protein_g: t.protein_g, proteinTarget_g: GOAL.protein_g })
  return {
    remaining,
    coachOnTarget: coach.status === 'on-target',
    widgetProtein: proteinBlock(t.protein_g, GOAL.protein_g).reached,
    widgetKcal: kcalBlock('gain', t.kcal, GOAL.kcal).reached,
    heroProtein: hero.lead.reached,
  }
}

async function expectAgreement() {
  const t = await dayTotalsCore(db, TODAY)
  const s = surfaces(t)
  const pR = proteinReached(t.protein_g, GOAL.protein_g)
  const kR = kcalReached(t.kcal, GOAL.kcal)
  expect(s.widgetProtein).toBe(pR)
  expect(s.heroProtein).toBe(pR)
  expect(s.widgetKcal).toBe(kR)
  expect(s.coachOnTarget).toBe(pR && kR)
  const history = await loadHistoryCore(db)
  const fact = dayOf(history, TODAY)
  expect(fact.protein_g).toBeCloseTo(t.protein_g, 6)
  expect(fact.kcal).toBeCloseTo(t.kcal, 6)
  expect(proteinTargetReached(fact)).toBe(pR)
  return t
}

maybe("a lifter's day", () => {
  beforeAll(() => {
    corpus = openNodeDb(DB_PATH, { readonly: true })
  })
  afterAll(async () => {
    await corpus.close()
  })
  beforeEach(async () => {
    db = openMemoryDb()
    await db.exec('PRAGMA foreign_keys = ON;')
    await migrate(db, at(1, 9))
    await db.run("INSERT INTO user_profile (id, sex, birth_year, height_cm, units, created_at) VALUES (1,'male',1998,180,'metric',?)", [at(1, 9)])
    await db.run(
      `INSERT INTO goals (effective_from, goal_type, target_kcal, target_raw_kcal, protein_g, fat_g, carbs_g, bmr, tdee)
       VALUES (?, 'gain', ?, ?, ?, ?, ?, 1800, 2700)`,
      [at(1, 9), GOAL.kcal, GOAL.kcal, GOAL.protein_g, GOAL.fat_g, GOAL.carbs_g],
    )
  })

  async function morning() {
    const chicken = await corpusFood('Chicken, broiler%breast%meat only%roasted%')
    const sel = await resolveSelection(corpus, candidate(chicken.id, chicken.name, chicken.energy_kcal))
    const foodMeal = await logManualFood(db, sel, at(27, 8))
    let t = await expectAgreement()
    expect(t.kcal).toBeCloseTo((chicken.energy_kcal * sel.grams) / 100, 6)
    expect(t.protein_g).toBeCloseTo((chicken.protein_g * sel.grams) / 100, 6)

    const quick = await quickAddCore(db, { kcal: 450, protein_g: 25 }, at(27, 10))
    const before = t
    t = await expectAgreement()
    expect(t.kcal).toBeCloseTo(before.kcal + 450, 6)
    expect(t.protein_g).toBeCloseTo(before.protein_g + 25, 6)
    expect(t.mealCount).toBe(2)
    const estimates = await db.get<{ n: number }>('SELECT COUNT(*) AS n FROM log_items WHERE is_estimate = 1')
    expect(estimates?.n).toBe(1)
    return { chicken, sel, foodMeal, quick }
  }

  it('step 2: food search and quick add: totals, coach remaining, widget, hero and quests agree after each log', async () => {
    await morning()
  })

  it('step 3: grams edit then undo returns totals exactly; delete then restore is identical and XP does not grow', async () => {
    const { foodMeal } = await morning()
    const before = await dayTotalsCore(db, TODAY)
    const xpBefore = dayXp(await loadHistoryCore(db), TODAY, { creatine: false, today: TODAY })
    const item = await db.get<{ id: number }>('SELECT id FROM log_items WHERE meal_id = ?', [foodMeal])
    const prior = await setItemGramsCore(db, item!.id, 333)
    expect((await dayTotalsCore(db, TODAY)).kcal).not.toBeCloseTo(before.kcal, 3)
    await restoreItemGramsCore(db, item!.id, prior)
    expect(await dayTotalsCore(db, TODAY)).toEqual(before)

    const snap = await deleteMealCore(db, foodMeal)
    await expectAgreement()
    await restoreMealCore(db, snap)
    expect(await dayTotalsCore(db, TODAY)).toEqual(before)
    expect(dayXp(await loadHistoryCore(db), TODAY, { creatine: false, today: TODAY })).toBeLessThanOrEqual(xpBefore)
  })

  it('step 4: one more log crosses the protein target and all four surfaces flip together', async () => {
    await morning()
    const t = await dayTotalsCore(db, TODAY)
    const short = GOAL.protein_g - t.protein_g
    expect(short).toBeGreaterThan(0)
    await quickAddCore(db, { kcal: Math.max(1, GOAL.kcal - t.kcal + 10), protein_g: short + 1 }, at(27, 19))
    const after = await expectAgreement()
    const s = surfaces(after)
    expect([s.widgetProtein, s.heroProtein, proteinTargetReached(dayOf(await loadHistoryCore(db), TODAY)), s.coachOnTarget]).toEqual([true, true, true, true])
  })

  it('step 5: a new gain phase keeps its pace and protein through an adaptive run eight days later; day 27 reads the first goal', async () => {
    await morning()
    await db.run('INSERT INTO weight_entries (local_date, weight_kg, logged_at) VALUES (?,?,?)', [TODAY, 80, at(27, 7)])
    const pct = pacePresets('gain', 'intermediate').at(-1)!.pct
    const plan = replan({
      sex: 'male', birthYear: 1998, heightCm: 180, weightKg: 80, activity: 'moderate', goal: 'gain', pctPerWeek: pct,
      goalWeightKg: 86, keepProtein_g: GOAL.protein_g, learnedTdee: null, nowMs: at(28, 7),
    })
    await startPhaseCore(db, plan, at(28, 7))
    for (let d = 28; d <= 35; d++) {
      const ts = new Date(2026, 10, d, 13).getTime()
      const date = addDays(TODAY, d - 27)
      await db.run('INSERT INTO weight_entries (local_date, weight_kg, logged_at) VALUES (?,?,?)', [date, 80, ts])
      for (const [slot, hour] of [['breakfast', 8], ['dinner', 19]] as const) {
        const t = new Date(2026, 10, d, hour).getTime()
        const m = await db.run("INSERT INTO meals (logged_at, local_date, meal_slot, analysis_status, created_at) VALUES (?,?,?,'complete',?)", [t, date, slot, t])
        await db.run(
          `INSERT INTO log_items (meal_id, matched_food_source, display_name, grams, gram_pathway, portion_source, snap_energy_kcal, snap_protein_g, snap_fat_g, snap_carb_g, logged_at)
           VALUES (?, 'corpus', 'Food', ?, 'x', 'x', 100, 10, 3, 10, ?)`,
          [Number(m.lastInsertRowId), 1000, t],
        )
      }
    }
    const out = await runAdaptiveCore(db, new Date(2026, 11, 5, 12).getTime())
    const latest = await db.get<{ rate_lb_per_week: number | null; protein_g: number; goal_type: string; target_raw_kcal: number; tdee: number }>('SELECT * FROM goals ORDER BY effective_from DESC, id DESC LIMIT 1')
    expect(out).toMatchObject({ ran: true, surfaced: true })
    expect(out.newKcal).not.toBe(out.previousKcal)
    // Adaptive rows store no pace by design (replan-core undoPhaseCore relies on it); the pace is the phase's offset.
    expect(latest).toMatchObject({ goal_type: 'gain', rate_lb_per_week: null, protein_g: GOAL.protein_g })
    expect(latest!.target_raw_kcal - latest!.tdee).toBeCloseTo(plan.targetRaw - plan.tdee, 0)
    const day27 = dayOf(await loadHistoryCore(db), TODAY)
    expect(day27.kcalTarget).toBe(GOAL.kcal)
    expect(day27.proteinTarget_g).toBe(GOAL.protein_g)
  })

  it('step 6: next day, yesterday counts as active in consistency', async () => {
    await morning()
    const c = consistencyOf(await loadHistoryCore(db), '2026-11-28')
    expect(c.last7[5]).toBe(true)
    expect(c.activeLast7).toBe(1)
    expect(c.totalActiveDays).toBe(1)
    expect(c.run).toBe(1)
  })

  it('step 7: backup round trip is identical; a payload with no tables is refused and nothing changes', async () => {
    await morning()
    const payload = await buildBackupPayload(db, { schemaVersion: USER_SCHEMA_VERSION, appVersion: 'test', now: at(27, 21) })
    const fresh = openMemoryDb()
    await fresh.exec('PRAGMA foreign_keys = ON;')
    await migrate(fresh, at(27, 21))
    const outcome = await importBackupPayload(fresh, JSON.parse(JSON.stringify(payload)) as BackupPayload, USER_SCHEMA_VERSION)
    expect(outcome.ok).toBe(true)
    expect(await dayTotalsCore(fresh, TODAY)).toEqual(await dayTotalsCore(db, TODAY))
    for (const table of ['goals', 'habit_logs', 'saved_meals', 'meals', 'log_items']) {
      const exists = await fresh.get<{ n: number }>("SELECT COUNT(*) AS n FROM sqlite_master WHERE type='table' AND name = ?", [table])
      if (!exists?.n) continue
      expect(await fresh.all(`SELECT * FROM ${table} ORDER BY rowid`)).toEqual(await db.all(`SELECT * FROM ${table} ORDER BY rowid`))
    }

    const totals = await dayTotalsCore(fresh, TODAY)
    await expect(importBackupPayload(fresh, { ...payload, tables: {} }, USER_SCHEMA_VERSION)).rejects.toThrow()
    expect(await dayTotalsCore(fresh, TODAY)).toEqual(totals)
    await fresh.close()
  })
})

describe('step 8: erase plan', () => {
  it('lists every provider and both app file directories', () => {
    expect([...ERASE_PLAN.credentialProviders].sort()).toEqual(Object.keys(PROVIDER_MODELS).sort())
    expect(ERASE_PLAN.directories).toEqual(expect.arrayContaining([MEALS_DIR, BACKUPS_DIR]))
  })
})
