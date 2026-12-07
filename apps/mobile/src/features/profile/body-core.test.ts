import { beforeEach, describe, expect, it } from 'vitest'
import { migrate, type DbAdapter } from '@nutai/db-adapter'
import { openMemoryDb } from '@nutai/db-adapter/node'
import { LB_PER_KG } from '@nutai/goals'
import { MINOR_NOTE, UNDERWEIGHT_NOTE } from '../../onboarding/plan-core'
import { currentPhaseCore, replan } from '../../onboarding/replan-core'
import {
  bodyChanges,
  bodyReplan,
  bodyReview,
  readBodyCore,
  saveBodyCore,
  undoBodyCore,
  type Body,
  type GoalNow,
} from './body-core'

const NOW = new Date(2026, 11, 7, 12).getTime() // local noon
const DAY = 86_400_000
const SEEDED: Body = { heightCm: 180, sex: 'male', birthYear: 2001, birthMonth: 1, birthDay: 1 }
const GOAL: GoalNow = { goalType: 'gain', targetKcal: 2850, protein_g: 165, adaptive: true }
const ctx = (goal: GoalNow = GOAL, weightKg = 82.4) => ({
  goal,
  phaseRateLb: 0.5,
  weightKg,
  activity: 'moderate' as const,
  learnedTdee: null,
  experience: 'intermediate' as const,
})
const plan = (target: number) => ({ ...bodyReplan(ctx(), SEEDED, NOW), target })

describe('bodyChanges', () => {
  it('height, under 0.5 cm is no change (imperial round trip)', () => {
    expect(bodyChanges(SEEDED, { ...SEEDED, heightCm: 182 }, false)).toEqual([{ label: 'Height', before: '180 cm', after: '182 cm' }])
    expect(bodyChanges(SEEDED, { ...SEEDED, heightCm: 180.34 }, true)).toEqual([])
    expect(bodyChanges(SEEDED, { ...SEEDED, heightCm: 182.88 }, true)).toEqual([{ label: 'Height', before: '5 ft 11 in', after: '6 ft 0 in' }])
  })
  it('sex', () => {
    expect(bodyChanges(SEEDED, { ...SEEDED, sex: 'female' }, false)).toEqual([{ label: 'Sex', before: 'Male', after: 'Female' }])
  })
  it('birth date compares all three parts', () => {
    expect(bodyChanges(SEEDED, { ...SEEDED, birthDay: 2 }, false)).toEqual([{ label: 'Birth Date', before: '1 Jan 2001', after: '2 Jan 2001' }])
    const old: Body = { ...SEEDED, birthMonth: null, birthDay: null }
    expect(bodyChanges(old, { ...old, heightCm: 182 }, false).map((c) => c.label)).toEqual(['Height'])
  })
})

describe('bodyReplan', () => {
  it('keeps the goal, the phase pace and the protein', () => {
    const p = bodyReplan(ctx(), { ...SEEDED, heightCm: 182 }, NOW)
    expect(p.goal).toBe('gain')
    expect(p.rateLbPerWeek).toBeCloseTo(0.5, 6)
    expect(p.macros.protein_g).toBe(165)
    expect(p).toEqual(
      replan({
        ...SEEDED,
        heightCm: 182,
        weightKg: 82.4,
        activity: 'moderate',
        goal: 'gain',
        pctPerWeek: (0.5 / LB_PER_KG / 82.4) * 100,
        goalWeightKg: null,
        keepProtein_g: 165,
        learnedTdee: null,
        nowMs: NOW,
      }),
    )
  })
  it('with no stored pace, uses the middle preset', () => {
    const p = bodyReplan({ ...ctx(), phaseRateLb: null }, SEEDED, NOW)
    expect(p.rateLbPerWeek).toBeCloseTo((0.375 / 100) * 82.4 * LB_PER_KG, 6)
  })
})

describe('bodyReview', () => {
  const height = bodyChanges(SEEDED, { ...SEEDED, heightCm: 182 }, false)
  it('formula targets show the new numbers', () => {
    const r = bodyReview({ changes: height, goal: GOAL, plan: plan(2870) })
    expect(r.title).toBe('Save this change?')
    expect(r.message).toBe('Height 180 cm to 182 cm\nCalories 2,850 to 2,870\nProtein stays 165 g\n\nYour goal and weekly adjusting stay on.')
    expect(r.options).toEqual(['save'])
    expect(bodyReview({ changes: height, goal: GOAL, plan: plan(2850) }).message).toContain('Calories stay 2,850')
    const two = bodyChanges(SEEDED, { ...SEEDED, heightCm: 182, sex: 'female' }, false)
    expect(bodyReview({ changes: two, goal: GOAL, plan: plan(2870) }).title).toBe('Save these changes?')
  })
  it('hand-set targets offer Keep My Numbers or Use New Numbers', () => {
    const r = bodyReview({ changes: height, goal: { ...GOAL, adaptive: false }, plan: plan(2870) })
    expect(r.options).toEqual(['keep', 'new'])
    expect(r.message).toContain('You set your own numbers, so they stay unless you pick Use New Numbers.')
    expect(r.message).toContain('Your goal stays as it is.')
  })
  it('a hand-set deficit cannot survive the under-18 guard', () => {
    const lose: GoalNow = { goalType: 'lose', targetKcal: 2200, protein_g: 165, adaptive: false }
    const after: Body = { ...SEEDED, birthYear: 2010 }
    const p = bodyReplan(ctx(lose), after, NOW)
    expect(p.deficitWithheld).toBe('minor')
    const r = bodyReview({ changes: bodyChanges(SEEDED, after, false), goal: lose, plan: p })
    expect(r.options).toEqual(['save'])
    expect(r.message).toContain(MINOR_NOTE)
    expect(r.message).not.toContain('Your goal stays as it is.')
  })
  it('a hand-set deficit cannot survive the BMI guard', () => {
    const lose: GoalNow = { goalType: 'lose', targetKcal: 1900, protein_g: 120, adaptive: false }
    const after: Body = { ...SEEDED, heightCm: 182 } // 60 kg: BMI 18.5 at 180 cm, 18.1 at 182 cm
    const p = bodyReplan(ctx(lose, 60), after, NOW)
    expect(p.deficitWithheld).toBe('underweight')
    const r = bodyReview({ changes: bodyChanges(SEEDED, after, false), goal: lose, plan: p })
    expect(r.options).toEqual(['save'])
    expect(r.message.endsWith(UNDERWEIGHT_NOTE)).toBe(true)
  })
})

describe('body DB', () => {
  let db: DbAdapter
  const goalCount = async () => (await db.get<{ n: number }>('SELECT COUNT(*) AS n FROM goals'))!.n
  const setting = async (key: string) => (await db.get<{ value: string }>('SELECT value FROM settings WHERE key = ?', [key]))?.value

  beforeEach(async () => {
    db = openMemoryDb()
    await migrate(db, NOW)
    await db.run(`INSERT INTO user_profile (id, sex, birth_year, height_cm, units, created_at) VALUES (1, 'male', 2001, 180, 'metric', 0)`)
    await db.run(`INSERT INTO settings (key, value) VALUES ('profile.birthMonth', '1'), ('profile.birthDay', '1')`)
    await db.run(
      `INSERT INTO goals (effective_from, goal_type, rate_lb_per_week, target_kcal, target_raw_kcal, protein_g, fat_g, carbs_g, bmr, tdee, adaptive)
       VALUES (?, 'gain', 0.5, 2850, 2850, 165, 80, 400, 1800, 2600, 1)`,
      [NOW - 30 * DAY],
    )
    await db.run(`INSERT INTO weight_entries (local_date, weight_kg, logged_at) VALUES ('2026-12-07', 82.4, ?)`, [NOW])
  })

  it('readBodyCore', async () => {
    expect(await readBodyCore(db)).toEqual(SEEDED)
  })

  it('a save appends a null-rate row and keeps the phase', async () => {
    const phase = await currentPhaseCore(db)
    const after: Body = { ...SEEDED, heightCm: 182 }
    const targets = bodyReplan(ctx(), after, NOW)
    await saveBodyCore(db, after, targets, true, NOW)
    expect(await currentPhaseCore(db)).toEqual(phase)
    const newest = await db.get<{ rate_lb_per_week: number | null; target_kcal: number; adaptive: number }>(
      'SELECT rate_lb_per_week, target_kcal, adaptive FROM goals ORDER BY effective_from DESC, id DESC LIMIT 1',
    )
    expect(newest).toEqual({ rate_lb_per_week: null, target_kcal: targets.target, adaptive: 1 })
    expect(await readBodyCore(db)).toEqual(after)
  })

  it('Keep My Numbers writes the profile only', async () => {
    await saveBodyCore(db, { ...SEEDED, sex: 'female' }, null, false, NOW)
    expect(await goalCount()).toBe(1)
    expect((await readBodyCore(db)).sex).toBe('female')
  })

  it('an old profile with only a birth year keeps no month or day', async () => {
    await db.run(`DELETE FROM settings WHERE key IN ('profile.birthMonth', 'profile.birthDay')`)
    await saveBodyCore(db, { ...SEEDED, heightCm: 182, birthMonth: null, birthDay: null }, null, true, NOW)
    expect(await setting('profile.birthMonth')).toBeUndefined()
    expect(await setting('profile.birthDay')).toBeUndefined()
  })

  it('Undo restores the profile, the settings and the goals', async () => {
    const after: Body = { heightCm: 170, sex: 'female', birthYear: 1999, birthMonth: 5, birthDay: 9 }
    const undo = await saveBodyCore(db, after, bodyReplan(ctx(), after, NOW), true, NOW)
    expect(await goalCount()).toBe(2)
    await undoBodyCore(db, undo)
    expect(await readBodyCore(db)).toEqual(SEEDED)
    expect([await setting('profile.birthMonth'), await setting('profile.birthDay')]).toEqual(['1', '1'])
    expect(await goalCount()).toBe(1)
  })

  it('Undo deletes month and day that were not set before', async () => {
    await db.run(`DELETE FROM settings WHERE key IN ('profile.birthMonth', 'profile.birthDay')`)
    const undo = await saveBodyCore(db, { ...SEEDED, birthMonth: 3, birthDay: 4 }, null, true, NOW)
    expect(await setting('profile.birthMonth')).toBe('3')
    await undoBodyCore(db, undo)
    expect(await setting('profile.birthMonth')).toBeUndefined()
    expect(await setting('profile.birthDay')).toBeUndefined()
  })
})
