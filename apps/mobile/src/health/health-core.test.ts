import { describe, expect, it } from 'vitest'
import { exerciseLabel, hcAvailability, healthCopyFor, nutritionRecord, weightRecord } from './health-core'

const meal = { id: '42', version: 1_700_000_000_123, loggedAt: Date.UTC(2026, 10, 28, 12, 30), kcal: 640, proteinG: 45.5, carbsG: 60, fatG: 20, name: 'Chicken, rice' }

describe('Health Connect availability', () => {
  it('maps the SDK status to what Profile can say', () => {
    expect(hcAvailability(3)).toBe('available')
    expect(hcAvailability(2)).toBe('needs-update')
    expect(hcAvailability(1)).toBe('unavailable')
    expect(hcAvailability(null)).toBe('unavailable')
  })
})

describe('nutritionRecord', () => {
  it('writes one record keyed by the meal sync id, so a higher version replaces it', () => {
    const r = nutritionRecord(meal)
    expect(r.metadata).toMatchObject({ clientRecordId: 'freebulk:meal:42', clientRecordVersion: meal.version })
    expect(r.energy).toEqual({ value: 640, unit: 'kilocalories' })
    expect(r.protein).toEqual({ value: 45.5, unit: 'grams' })
    expect(r.totalCarbohydrate).toEqual({ value: 60, unit: 'grams' })
    expect(r.totalFat).toEqual({ value: 20, unit: 'grams' })
    expect(r.name).toBe('Chicken, rice')
    expect(r.startTime).toBe('2026-11-28T12:30:00.000Z')
    expect(Date.parse(r.endTime)).toBeGreaterThan(Date.parse(r.startTime))
  })

  it('leaves a blank macro out instead of writing 0 g', () => {
    const r = nutritionRecord({ ...meal, proteinG: null, fatG: null })
    expect('protein' in r).toBe(false)
    expect('totalFat' in r).toBe(false)
    expect(r.totalCarbohydrate).toEqual({ value: 60, unit: 'grams' })
  })
})

describe('weightRecord', () => {
  it('is keyed by local date, like the HealthKit sample, and versioned by the write, not by when it was logged', () => {
    const r = weightRecord({ localDate: '2026-11-28', kg: 81.4, loggedAt: 1_764_000_000_000, version: 1_764_000_000_777 })
    expect(r.weight).toEqual({ value: 81.4, unit: 'kilograms' })
    expect(r.time).toBe(new Date(1_764_000_000_000).toISOString())
    expect(r.metadata).toMatchObject({ clientRecordId: 'freebulk:weight:2026-11-28', clientRecordVersion: 1_764_000_000_777 })
  })
})

describe('exerciseLabel', () => {
  it('turns an ExerciseType key into plain words', () => {
    expect(exerciseLabel('STRENGTH_TRAINING')).toBe('Strength Training')
    expect(exerciseLabel('RUNNING_TREADMILL')).toBe('Running Treadmill')
    expect(exerciseLabel('OTHER_WORKOUT')).toBe('Workout')
    expect(exerciseLabel(undefined)).toBe('Workout')
  })
})

describe('healthCopyFor', () => {
  it('keeps the iOS words and says Health Connect on Android', () => {
    expect(healthCopyFor('ios')!.name).toBe('Apple Health')
    expect(healthCopyFor('ios')!.toggleLabel).toBe('Sync with Apple Health')
    const android = healthCopyFor('android')!
    expect(android.name).toBe('Health Connect')
    for (const text of [android.sectionFooter, android.toggleLabel, android.privacyReads, android.eraseLeftovers]) {
      expect(text).not.toMatch(/Apple|iOS|Health app/)
    }
    expect(healthCopyFor('web')).toBeNull()
  })

  it('iOS never claims a grant; Android says what was granted', () => {
    expect(healthCopyFor('ios')!.connectResult({ prompted: true }).title).toBe('Done')
    const a = healthCopyFor('android')!
    expect(a.connectResult({ prompted: true, granted: 0, requested: 6 }).title).toBe('Nothing allowed')
    expect(a.connectResult({ prompted: true, granted: 3, requested: 6 }).message).toContain('Some access')
    expect(a.connectResult({ prompted: true, granted: 6, requested: 6 }).title).toBe('Connected')
    expect(a.connectResult({ prompted: false }).title).toBe('Health Connect did not respond')
  })
})
