import { beforeEach, describe, expect, it } from 'vitest'
import { migrate, type DbAdapter } from '@nutai/db-adapter'
import { openMemoryDb } from '@nutai/db-adapter/node'
import { safeFloor, mifflinStJeor } from '@nutai/goals'
import { localDate } from '../data/date-utils'
import { goalForDayCore } from '../data/today-core'
import { MINOR_NOTE } from './plan-core'
import {
  currentPhaseCore,
  learnedTdeeCore,
  paceChoices,
  pacePresets,
  parseGoalWeight,
  replan,
  setAdaptiveCore,
  startPhaseCore,
  undoPhaseCore,
  type ReplanInputs,
} from './replan-core'

const NOW = new Date(2026, 10, 27, 12).getTime() // local noon, any time zone
const DAY = 86_400_000

const lifter: ReplanInputs = {
  sex: 'male',
  birthYear: 1998,
  heightCm: 180,
  weightKg: 85,
  activity: 'moderate',
  goal: 'lose',
  pctPerWeek: 0.5,
  goalWeightKg: null,
  keepProtein_g: null,
  learnedTdee: null,
  nowMs: NOW,
}

describe('pacePresets', () => {
  it('stays inside the recommended band for each goal and experience', () => {
    expect(pacePresets('lose', 'intermediate').map((p) => p.pct)).toEqual([0.5, 0.75, 1])
    expect(pacePresets('gain', 'intermediate').map((p) => p.pct)).toEqual([0.25, 0.375, 0.5])
    // Advanced band is 0 to 0.25: a 0 %/week "gain" is not offered.
    expect(pacePresets('gain', 'advanced').map((p) => p.pct)).toEqual([0.125, 0.25])
    expect(pacePresets('maintain', 'intermediate').map((p) => p.pct)).toEqual([0])
  })
})

describe('paceChoices', () => {
  it('opens on the preset that equals the current pace (0.2 kg a week at 80 kg = 0.25 %)', () => {
    const c = paceChoices('gain', 'intermediate', { goalType: 'gain', pct: 0.25 })
    expect(c.initial).toBe(0.25)
    expect(c.options.map((o) => o.pct)).toEqual([0.25, 0.375, 0.5])
    expect(c.options.some((o) => o.current)).toBe(false)
  })
  it('adds a pace between presets as Current and opens on it', () => {
    const c = paceChoices('gain', 'intermediate', { goalType: 'gain', pct: 0.3 })
    expect(c.initial).toBe(0.3)
    expect(c.options).toEqual([
      { pct: 0.25, current: false },
      { pct: 0.3, current: true },
      { pct: 0.375, current: false },
      { pct: 0.5, current: false },
    ])
  })
  it('opens on the middle preset with no current pace, or on another goal', () => {
    expect(paceChoices('gain', 'intermediate', { goalType: 'gain', pct: null }).initial).toBe(0.375)
    expect(paceChoices('gain', 'intermediate', null).initial).toBe(0.375)
    expect(paceChoices('lose', 'intermediate', { goalType: 'gain', pct: 0.25 }).initial).toBe(0.75)
  })
})

describe('replan', () => {
  it('switching to lose sets a deficit inside the band, from the formula estimate', () => {
    const r = replan(lifter)
    expect(r.goal).toBe('lose')
    expect(r.tdeeSource).toBe('formula')
    // 0.5 % of 85 kg a week, in lb.
    expect(r.rateLbPerWeek).toBeCloseTo(0.005 * 85 * 2.20462, 5)
    expect(r.target).toBeLessThan(r.tdee)
    expect(r.floorApplied).toBe(false)
    expect(r.tdee - r.target).toBeCloseTo((r.rateLbPerWeek * 3500) / 7, 5)
    expect(r.deficitWithheld).toBe(false)
    expect(r.note).toBeNull()
  })

  it('never goes under the safe floor', () => {
    // A light, sedentary woman: the 1 %/week deficit would cross the floor.
    const r = replan({ ...lifter, sex: 'female', weightKg: 60, heightCm: 165, activity: 'sedentary', pctPerWeek: 1 })
    const bmr = mifflinStJeor({ sex: 'female', weightKg: 60, heightCm: 165, ageYears: 28 })
    expect(r.floorApplied).toBe(true)
    expect(r.target).toBeCloseTo(safeFloor('female', bmr), 5)
    expect(r.targetRaw).toBeLessThan(r.target)
  })

  it('starts from the learned expenditure when the adaptive loop has one, and says so', () => {
    const r = replan({ ...lifter, learnedTdee: 3100 })
    expect(r.tdeeSource).toBe('learned')
    expect(r.tdee).toBe(3100)
    expect(r.targetRaw).toBeCloseTo(3100 - (r.rateLbPerWeek * 3500) / 7, 5)
  })

  it('gives an under-18 lifter maintenance and the same note as onboarding', () => {
    const r = replan({ ...lifter, birthYear: 2009 })
    expect(r.goal).toBe('maintain')
    expect(r.rateLbPerWeek).toBe(0)
    expect(r.target).toBeCloseTo(r.tdee, 5)
    expect(r.deficitWithheld).toBe('minor')
    expect(r.note).toBe(MINOR_NOTE)
  })

  it('lets someone who turned 18 earlier this year cut, when the full birth date is known', () => {
    const thisYear = new Date(lifter.nowMs).getFullYear()
    const r = replan({ ...lifter, birthYear: thisYear - 18, birthMonth: 1, birthDay: 1 })
    expect(r.deficitWithheld).toBe(false)
    expect(r.goal).toBe('lose')
  })

  it('sets protein from the reference weight for a very heavy body and flags the cap', () => {
    const r = replan({ ...lifter, weightKg: 227, heightCm: 150, sex: 'female', pctPerWeek: 0.5 })
    expect(r.macros.referenceCapped).toBe(true)
    expect(r.macros.protein_g).toBe(Math.round(2.2 * 67.5))
    expect(4 * r.macros.protein_g + 9 * r.macros.fat_g).toBeLessThanOrEqual(Math.round(r.target))
  })

  it('gives maintenance when the current or goal weight is under BMI 18.5', () => {
    expect(replan({ ...lifter, weightKg: 58 }).deficitWithheld).toBe('underweight')
    const r = replan({ ...lifter, goalWeightKg: 59 })
    expect(r.goal).toBe('maintain')
    expect(r.deficitWithheld).toBe('underweight')
    expect(r.note).toMatch(/BMI of 18.5/)
  })

  it('keeps protein per kg when asked, otherwise uses the goal default', () => {
    expect(replan(lifter).macros.protein_g).toBe(Math.round(2.2 * 85))
    // Same weight before and after, so keeping the grams keeps the g/kg.
    const kept = replan({ ...lifter, keepProtein_g: 162 })
    expect(kept.macros.protein_g).toBe(162)
    // Carbs stay the remainder of what is shown.
    const m = kept.macros
    expect(4 * m.protein_g + 9 * m.fat_g + 4 * m.carbs_g).toBeCloseTo(Math.round(kept.target), 5)
  })
})

describe('parseGoalWeight', () => {
  it('ignores a partial entry on the way to a real one, so the guard never fires on "6" of "60"', () => {
    expect(parseGoalWeight('6', false, 85, 'lose')).toBeNull()
    expect(parseGoalWeight('75', false, 85, 'lose')).toBe(75)
    expect(parseGoalWeight('165', true, 85, 'lose')).toBeCloseTo(165 / 2.20462, 5)
  })

  it('is cleared by an empty field and ignores the wrong direction or under 2 lb', () => {
    expect(parseGoalWeight('', false, 85, 'lose')).toBeNull()
    expect(parseGoalWeight('90', false, 85, 'lose')).toBeNull()
    expect(parseGoalWeight('84.5', false, 85, 'lose')).toBeNull()
    expect(parseGoalWeight('90,5', false, 85, 'gain')).toBe(90.5)
    expect(parseGoalWeight('80', false, 85, 'maintain')).toBeNull()
  })
})

describe('phase rows', () => {
  let h: DbAdapter
  const bulkStart = NOW - 90 * DAY

  beforeEach(async () => {
    h = openMemoryDb()
    await migrate(h, bulkStart)
    await h.run(`INSERT INTO user_profile (id, sex, units, created_at) VALUES (1, 'male', 'metric', 0)`)
    await h.run(
      `INSERT INTO goals (effective_from, goal_type, rate_lb_per_week, target_kcal, target_raw_kcal, protein_g, fat_g, carbs_g, bmr, tdee, adaptive)
       VALUES (?, 'gain', 0.5, 3000, 3000, 160, 80, 400, 1850, 2750, 1)`,
      [bulkStart],
    )
  })

  it('appends a new row and old days still read against the bulk', async () => {
    await h.run(`INSERT INTO settings (key, value) VALUES ('goal.desiredWeightKg', '95')`)
    const started = await startPhaseCore(h, replan({ ...lifter, goalWeightKg: 78 }), NOW)
    expect(await h.get<{ n: number }>('SELECT COUNT(*) AS n FROM goals')).toEqual({ n: 2 })
    expect(await h.get(`SELECT value FROM settings WHERE key = 'goal.desiredWeightKg'`)).toEqual({ value: '78' })

    const old = await goalForDayCore(h, localDate(bulkStart + 10 * DAY), { eatMore: false, adjustedKcal: null })
    expect(old?.goalType).toBe('gain')
    expect(old?.targetKcal).toBe(3000)
    const today = await goalForDayCore(h, localDate(NOW), { eatMore: false, adjustedKcal: null })
    expect(today?.goalType).toBe('lose')

    expect(await currentPhaseCore(h)).toMatchObject({ goalType: 'lose', since: NOW })

    await undoPhaseCore(h, started)
    const left = await h.all<{ goal_type: string }>('SELECT goal_type FROM goals')
    expect(left).toEqual([{ goal_type: 'gain' }])
    expect(await h.get(`SELECT value FROM settings WHERE key = 'goal.desiredWeightKg'`)).toEqual({ value: '95' })
  })

  it('Undo also removes rows the adaptive loop wrote on top of the new phase, and nothing older', async () => {
    await h.run(
      `INSERT INTO goals (effective_from, goal_type, rate_lb_per_week, target_kcal, target_raw_kcal, protein_g, fat_g, carbs_g, bmr, tdee, adaptive)
       VALUES (?, 'gain', NULL, 3100, 3100, 160, 80, 425, 1850, 2850, 1)`,
      [bulkStart + 30 * DAY],
    )
    const started = await startPhaseCore(h, replan(lifter), NOW)
    await h.run(
      `INSERT INTO goals (effective_from, goal_type, rate_lb_per_week, target_kcal, target_raw_kcal, protein_g, fat_g, carbs_g, bmr, tdee, adaptive)
       VALUES (?, 'lose', NULL, 2300, 2300, 187, 64, 240, 1850, 2800, 1)`,
      [NOW + 1000],
    )
    await undoPhaseCore(h, started)
    const left = await h.all<{ goal_type: string }>('SELECT goal_type FROM goals ORDER BY id')
    expect(left).toEqual([{ goal_type: 'gain' }, { goal_type: 'gain' }])
  })

  it('writes the row and the goal weight together or not at all', async () => {
    await h.exec('DROP TABLE settings')
    await expect(startPhaseCore(h, replan(lifter), NOW)).rejects.toThrow()
    expect(await h.get<{ n: number }>('SELECT COUNT(*) AS n FROM goals')).toEqual({ n: 1 })
  })

  it('a new phase is a fresh plan: adapting starts on, even after a hand-set calorie target', async () => {
    await h.run('UPDATE goals SET adaptive = 0')
    expect(replan(lifter).adaptive).toBe(true)
    await startPhaseCore(h, replan(lifter), NOW)
    expect(await h.get('SELECT adaptive FROM goals ORDER BY id DESC LIMIT 1')).toEqual({ adaptive: 1 })
  })

  it('the adapt toggle appends a copy of the current targets with only the flag changed', async () => {
    const cols = 'goal_type, rate_lb_per_week, target_kcal, target_raw_kcal, floor_applied, protein_g, fat_g, carbs_g, bmr, tdee'
    const before = await h.get(`SELECT ${cols} FROM goals`)
    await setAdaptiveCore(h, false, NOW)
    const rows = await h.all<Record<string, unknown>>(`SELECT effective_from, adaptive, ${cols} FROM goals ORDER BY id`)
    expect(rows).toHaveLength(2)
    // No pace: a toggle is not a new phase, so the phase keeps its start date and Undo of a phase still clears it.
    expect(rows[1]).toEqual({ ...(before as object), rate_lb_per_week: null, effective_from: NOW, adaptive: 0 })
    expect(await currentPhaseCore(h)).toEqual({ goalType: 'gain', rateLbPerWeek: 0.5, since: bulkStart })

    await setAdaptiveCore(h, true, NOW + 1000)
    expect(await h.get('SELECT adaptive, target_kcal FROM goals ORDER BY id DESC LIMIT 1')).toEqual({ adaptive: 1, target_kcal: 3000 })
  })

  it('a new phase of the same goal type shows its own pace and start date', async () => {
    await startPhaseCore(h, replan({ ...lifter, goal: 'gain', pctPerWeek: 0.25 }), NOW)
    expect(await currentPhaseCore(h)).toEqual({
      goalType: 'gain',
      rateLbPerWeek: expect.closeTo(0.0025 * 85 * 2.20462, 5) as number,
      since: NOW,
    })
  })

  it('dates a phase from its first row, not from later adaptive rows', async () => {
    await h.run(
      `INSERT INTO goals (effective_from, goal_type, rate_lb_per_week, target_kcal, target_raw_kcal, protein_g, fat_g, carbs_g, bmr, tdee, adaptive)
       VALUES (?, 'gain', NULL, 3100, 3100, 160, 80, 425, 1850, 2850, 1)`,
      [bulkStart + 30 * DAY],
    )
    expect(await currentPhaseCore(h)).toEqual({ goalType: 'gain', rateLbPerWeek: 0.5, since: bulkStart })
  })

  it('reads a learned expenditure only once the adaptive loop has updated', async () => {
    expect(await learnedTdeeCore(h)).toBeNull()
    await h.run(`INSERT INTO settings (key, value) VALUES ('adaptive.updateCount', '3'), ('adaptive.tdeeEstimate', '2980')`)
    expect(await learnedTdeeCore(h)).toBe(2980)
    // A hand-set target stops the loop; its old estimate is not used.
    await h.run(
      `INSERT INTO goals (effective_from, goal_type, target_kcal, target_raw_kcal, protein_g, fat_g, carbs_g, bmr, tdee, adaptive)
       VALUES (?, 'gain', 2900, 2900, 160, 80, 375, 1850, 2750, 0)`,
      [bulkStart + DAY],
    )
    expect(await learnedTdeeCore(h)).toBeNull()
  })
})
