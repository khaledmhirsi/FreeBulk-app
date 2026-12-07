import { describe, expect, it } from 'vitest'
import { mifflinStJeor } from '@nutai/goals'
import { clampHeightCm, deficitGuard, planInputs, shownBmr } from './plan-core'
import { ageFrom, defaultWeightKg, kgToLb, unitsForLocale } from './store'

const base = { weightKg: 80, heightCm: 180, desiredWeightKg: null }

describe('planInputs', () => {
  it('maintains when no goal was chosen or maintain was', () => {
    expect(planInputs({ ...base, goal: null })).toMatchObject({ goal: 'maintain', rateLbPerWeek: 0 })
    expect(planInputs({ ...base, goal: 'maintain', desiredWeightKg: 90 })).toMatchObject({
      goal: 'maintain',
      rateLbPerWeek: 0,
      targetKg: null,
    })
  })

  it('gains at 0.25% of body weight a week when no goal weight is given', () => {
    const p = planInputs({ ...base, goal: 'gain' })
    expect(p.goal).toBe('gain')
    expect(p.rateLbPerWeek).toBeCloseTo(0.44, 2)
    expect(p.targetKg).toBeNull()
  })

  it('caps a gain at 0.5% of body weight a week however far the goal weight is', () => {
    const p = planInputs({ ...base, goal: 'gain', desiredWeightKg: 100 })
    expect(p.rateLbPerWeek).toBeCloseTo(0.88, 2)
    expect(p.targetKg).toBe(100)
  })

  it('ignores a goal weight that points the wrong way or is within the threshold', () => {
    expect(planInputs({ ...base, goal: 'gain', desiredWeightKg: 70 }).targetKg).toBeNull()
    expect(planInputs({ ...base, goal: 'lose', desiredWeightKg: 79.5 }).targetKg).toBeNull()
  })

  it('loses at no more than 1 lb a week', () => {
    expect(planInputs({ ...base, goal: 'lose' }).rateLbPerWeek).toBeCloseTo(0.88, 2)
    expect(planInputs({ ...base, weightKg: 120, goal: 'lose' }).rateLbPerWeek).toBe(1)
    expect(planInputs({ ...base, goal: 'lose', desiredWeightKg: 60 }).rateLbPerWeek).toBe(1)
  })

  it('never sets a deficit toward a goal weight under BMI 18.5', () => {
    // 59 kg at 180 cm is BMI 18.2.
    expect(planInputs({ ...base, goal: 'lose', desiredWeightKg: 59 })).toEqual({
      goal: 'maintain',
      rateLbPerWeek: 0,
      targetKg: null,
      deficitWithheld: 'underweight',
    })
  })

  it('never sets a deficit for someone already under BMI 18.5, even with no goal weight', () => {
    expect(planInputs({ ...base, weightKg: 58, goal: 'lose' }).deficitWithheld).toBe('underweight')
    expect(planInputs({ ...base, weightKg: 58, goal: 'gain' }).deficitWithheld).toBe(false)
  })

  it('turns a lose goal into maintenance for anyone under 18, and leaves their other goals alone', () => {
    const now = new Date(2026, 10, 27, 12).getTime()
    // 17 until 28 November 2026.
    const minor = { ...base, birthYear: 2008, birthMonth: 11, birthDay: 28 }
    expect(planInputs({ ...minor, goal: 'lose', desiredWeightKg: 70 }, now)).toEqual({
      goal: 'maintain',
      rateLbPerWeek: 0,
      targetKg: null,
      deficitWithheld: 'minor',
    })
    expect(planInputs({ ...minor, goal: 'gain' }, now)).toMatchObject({ goal: 'gain', deficitWithheld: false })
    // 18 today.
    expect(planInputs({ ...minor, birthDay: 27, goal: 'lose' }, now)).toMatchObject({ goal: 'lose', deficitWithheld: false })
    // 13 is still the youngest plan the app makes.
    expect(planInputs({ ...minor, birthYear: 2013, goal: 'lose' }, now).deficitWithheld).toBe('minor')
  })
})

describe('the 18th birthday, in local time', () => {
  const born = { ...base, goal: 'lose' as const, birthYear: 2008, birthMonth: 11, birthDay: 27 }
  const local = (day: number, hour: number, minute = 0) => new Date(2026, 10, day, hour, minute).getTime()

  it('holds maintenance until the last minute of the day before', () => {
    expect(ageFrom(born, local(26, 23, 59))).toBe(17)
    expect(planInputs(born, local(26, 23, 59)).deficitWithheld).toBe('minor')
  })

  it('allows a deficit from the first minute of the birthday', () => {
    // 00:01 local is still the day before in UTC for anyone east of Greenwich.
    expect(ageFrom(born, local(27, 0, 1))).toBe(18)
    expect(planInputs(born, local(27, 0, 1))).toMatchObject({ goal: 'lose', deficitWithheld: false })
  })

  it('and the day after', () => {
    expect(ageFrom(born, local(28, 12))).toBe(18)
    expect(planInputs(born, local(28, 12)).deficitWithheld).toBe(false)
  })
})

describe('deficitGuard (Edit Goals)', () => {
  const adult = { birthYear: 1996, nowMs: new Date(2026, 11, 4).getTime(), weightKg: 80, heightCm: 180 }

  it('lets an adult at a healthy weight set a deficit', () => {
    expect(deficitGuard(adult)).toBe(false)
    expect(deficitGuard({ ...adult, birthYear: null, heightCm: null })).toBe(false)
  })

  it('holds anyone who could still be 17 this year at maintenance', () => {
    expect(deficitGuard({ ...adult, birthYear: 2008 })).toBe('minor')
    expect(deficitGuard({ ...adult, birthYear: 2007 })).toBe(false)
  })

  it('treats someone who turned 18 earlier this year as an adult, once the full date is known', () => {
    const full = { ...adult, birthYear: 2008, birthMonth: 3, birthDay: 10 }
    expect(deficitGuard(full)).toBe(false)
    expect(deficitGuard({ ...full, birthMonth: 12, birthDay: 20 })).toBe('minor')
    expect(deficitGuard({ ...full, birthMonth: 12, birthDay: 4 })).toBe(false)
  })

  it('holds anyone under BMI 18.5 at maintenance', () => {
    // 58 kg at 180 cm is BMI 17.9.
    expect(deficitGuard({ ...adult, weightKg: 58 })).toBe('underweight')
  })
})

describe('unitsForLocale', () => {
  it('starts in pounds only where the region weighs people in pounds', () => {
    expect(unitsForLocale('en-US')).toBe('imperial')
    expect(unitsForLocale('en-LR')).toBe('imperial')
    expect(unitsForLocale('en-QA')).toBe('metric')
    expect(unitsForLocale('ar-QA')).toBe('metric')
    expect(unitsForLocale('fr-FR')).toBe('metric')
    expect(unitsForLocale('zh-Hant-TW')).toBe('metric')
  })
  it('keeps pounds when the region is unknown', () => {
    expect(unitsForLocale('en')).toBe('imperial')
    expect(unitsForLocale(undefined)).toBe('imperial')
  })
})

describe('body limits', () => {
  it('smallest allowed body never shows a negative BMR', () => {
    // 2 ft 0 in (61 cm), 60 lb, female, 100 years old gave -7.8 before heights were held to 100 to 250 cm.
    const smallest = { sex: 'female' as const, weightKg: 60 / 2.20462, heightCm: clampHeightCm(61), ageYears: 100 }
    expect(mifflinStJeor(smallest)).toBeGreaterThan(0)
    expect(shownBmr(-7.8)).toBe(0)
  })
  it('holds heights to 100 to 250 cm', () => {
    expect(clampHeightCm(61)).toBe(100)
    expect(clampHeightCm(275)).toBe(250)
    expect(clampHeightCm(168)).toBe(168)
  })
  it('starts the weight ruler on a whole number in the unit shown', () => {
    expect(Math.abs(kgToLb(defaultWeightKg('imperial')) - 175)).toBeLessThan(1e-6)
    expect(defaultWeightKg('metric')).toBe(80)
  })
})
