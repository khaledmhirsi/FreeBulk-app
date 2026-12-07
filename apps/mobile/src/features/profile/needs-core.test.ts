import { beforeEach, describe, expect, it } from 'vitest'
import { migrate, type DbAdapter } from '@nutai/db-adapter'
import { openMemoryDb } from '@nutai/db-adapter/node'
import { safeFloor } from '@nutai/goals'
import { BACKUP_EXPORTED_KEY } from '../../data/backup-core'
import { addDays } from '../../data/today-core'
import { TRAINING_KEYS, trainingDayTargets, weekdayOf } from '../training/training-core'
import { shiftText } from './rows-core'
import { NOT_NOW_KEY, needsCore, notNowCore, visibleNeeds, weekdayPattern, type NeedItem, type NeedsEnv } from './needs-core'

const TODAY = '2026-10-16'
const NOW = Date.UTC(2026, 9, 16, 12)
const lastDays = (n: number, weekdays: number[]) =>
  Array.from({ length: n }, (_, i) => addDays(TODAY, -1 - i)).filter((d) => weekdays.includes(weekdayOf(d)))

describe('weekdayPattern', () => {
  const MWF = [1, 3, 5]
  it('finds the weekdays seen in at least 2 of the last 3 weeks', () => {
    expect(weekdayPattern(lastDays(21, MWF), TODAY)).toEqual([1, 3, 5])
    const oneSat = [...lastDays(21, MWF), lastDays(7, [6])[0]!]
    expect(weekdayPattern(oneSat, TODAY)).toEqual([1, 3, 5])
  })
  it('needs 3 weeks of history', () => {
    expect(weekdayPattern(lastDays(14, MWF), TODAY)).toBeNull()
  })
  it('is null for every day or no day', () => {
    expect(weekdayPattern(lastDays(21, [0, 1, 2, 3, 4, 5, 6]), TODAY)).toBeNull()
    expect(weekdayPattern([], TODAY)).toBeNull()
  })
})

describe('needsCore', () => {
  let db: DbAdapter
  const setting = (key: string, value: string) => db.run('INSERT OR REPLACE INTO settings (key, value) VALUES (?,?)', [key, value])
  const workouts = async (weekdays: number[]) => {
    for (const d of lastDays(21, weekdays)) {
      await db.run(`INSERT INTO exercise_entries (local_date, name, kcal, provenance, external_id, logged_at) VALUES (?,?,?,?,?,?)`, [d, 'Lift', 300, 'manual', null, 0])
    }
  }
  const goal = (kcal: number, bmr: number) =>
    db.run(
      `INSERT INTO goals (effective_from, goal_type, target_kcal, target_raw_kcal, protein_g, fat_g, carbs_g, bmr, tdee) VALUES (0, 'gain', ?, ?, 160, 80, 360, ?, 2500)`,
      [kcal, kcal, bmr],
    )
  const needs = () => needsCore(db, TODAY, { healthAvailable: false, healthName: 'Apple Health', canSavePhotos: false, canRemind: true })
  const BACKUP: NeedItem = { id: 'backup', key: 'backup', title: 'No backup yet', detail: 'Your log lives only on this phone.', action: 'Back Up' }

  beforeEach(async () => {
    db = openMemoryDb()
    await migrate(db, NOW)
    await db.run(`INSERT INTO user_profile (id, sex, units, created_at) VALUES (1, 'male', 'metric', 0)`)
    await goal(2850, 1800)
  })

  it('asks for a backup until one is exported', async () => {
    expect(await needs()).toEqual([BACKUP])
    await setting(BACKUP_EXPORTED_KEY, '123')
    expect(await needs()).toEqual([])
  })

  it('offers the training days it saw, unless they are set', async () => {
    await setting(BACKUP_EXPORTED_KEY, '123')
    await workouts([1, 3, 5])
    expect(await needs()).toEqual([
      { id: 'days', key: 'days:1,3,5', title: 'Your workouts look like Mon, Wed, Fri', detail: 'Used for your day type on Home and Workouts', action: 'Use These', days: [1, 3, 5] },
    ])
    await setting(TRAINING_KEYS.eatMore, '1')
    expect((await needs())[0]!.detail).toBe('Training days +114 kcal, rest days -86, same weekly total')
    await setting(TRAINING_KEYS.weekdays, '1,3,5')
    expect(await needs()).toEqual([])
  })

  it('shows the floor-clamped split', async () => {
    await db.run('DELETE FROM goals')
    await goal(1700, 1380)
    await setting(BACKUP_EXPORTED_KEY, '123')
    await setting(TRAINING_KEYS.eatMore, '1')
    await workouts([1, 3, 5])
    const floor = safeFloor('male', 1380)
    expect(floor).toBeGreaterThan(1700 - (200 * 3) / 7) // the floor bites: rest days cannot drop the full 86
    const t = trainingDayTargets({ baseKcal: 1700, trainingDaysPerWeek: 3, floorKcal: floor })
    expect(t.restKcal).toBeCloseTo(floor)
    const detail = (await needs())[0]!.detail
    expect(detail).toBe(shiftText(1700, Math.round(t.trainingKcal), Math.round(t.restKcal)))
    expect(detail).toBe('Training days +59 kcal, rest days -44, same weekly total')
  })

  it('remembers Not Now per key', async () => {
    await notNowCore(db, 'backup')
    expect(await needs()).toEqual([])
    expect(JSON.parse((await db.get<{ value: string }>('SELECT value FROM settings WHERE key = ?', [NOT_NOW_KEY]))!.value)).toEqual(['backup'])
    await workouts([1, 3, 5])
    await notNowCore(db, 'days:1,3,5')
    expect(await needs()).toEqual([])
    await db.run('DELETE FROM exercise_entries')
    await workouts([2, 4])
    await db.run(`INSERT INTO exercise_entries (local_date, name, kcal, provenance, external_id, logged_at) VALUES ('2026-01-01','Lift',300,'manual',NULL,0)`)
    expect((await needs()).map((n) => n.key)).toEqual(['days:2,4'])
  })
})

describe('needsCore asks in context', () => {
  let db: DbAdapter
  const needs = (env: Partial<NeedsEnv> = {}) =>
    needsCore(db, TODAY, { healthAvailable: false, healthName: 'Apple Health', canSavePhotos: false, canRemind: true, ...env })
  const setting = (key: string, value: string) => db.run('INSERT OR REPLACE INTO settings (key, value) VALUES (?,?)', [key, value])
  const meal = (date: string, photo: string | null = null) =>
    db.run(`INSERT INTO meals (logged_at, local_date, photo_uri, created_at) VALUES (0, ?, ?, 0)`, [date, photo])
  const weigh = (date: string) => db.run(`INSERT INTO weight_entries (local_date, weight_kg, logged_at) VALUES (?, 80, 0)`, [date])
  const ids = async (env = {}) => (await needs(env)).map((n) => n.id)

  beforeEach(async () => {
    db = openMemoryDb()
    await migrate(db, NOW)
    await setting(BACKUP_EXPORTED_KEY, '123')
  })

  it('offers reminders after the 3rd logged day', async () => {
    await meal('2026-10-10')
    await meal('2026-10-10')
    await meal('2026-10-11')
    expect(await ids()).toEqual([])
    await meal('2026-10-12')
    expect(await needs()).toEqual([
      { id: 'reminders', key: 'reminders', title: 'Want a nudge to log?', detail: 'You have logged on 3 days. At most 2 a day, learned from when you log.', action: 'Turn On' },
    ])
    await setting('coaching.suppressNudges', 'true')
    expect(await ids()).toEqual([])
    await setting('coaching.suppressNudges', 'false')
    await setting('reminders.enabled', 'true')
    expect(await ids()).toEqual([])
  })

  it('never offers reminders on a build with no notifications', async () => {
    for (const d of ['2026-10-10', '2026-10-11', '2026-10-12']) await meal(d)
    expect(await ids()).toEqual(['reminders'])
    expect(await ids({ canRemind: false })).toEqual([])
  })

  it('offers Health after a real weigh-in or workout', async () => {
    const on = { healthAvailable: true }
    await weigh('2026-10-01')
    expect(await ids(on)).toEqual([])
    await weigh('2026-10-08')
    expect(await needs(on)).toEqual([
      { id: 'health', key: 'health', title: 'Sync with Apple Health?', detail: 'Weight and workouts, kept in step.', action: 'Turn On' },
    ])
    expect(await ids({ healthAvailable: false })).toEqual([])
    await setting('health.intent', 'true')
    expect(await ids(on)).toEqual([])
  })

  it('offers Health after one manual workout and one weigh-in', async () => {
    await weigh('2026-10-01')
    await db.run(`INSERT INTO exercise_entries (local_date, name, kcal, provenance, external_id, logged_at) VALUES ('2026-10-09','Lift',300,'manual',NULL,0)`)
    expect(await ids({ healthAvailable: true, healthName: 'Health Connect' })).toEqual(['health'])
    expect((await needs({ healthAvailable: true, healthName: 'Health Connect' }))[0]!.title).toBe('Sync with Health Connect?')
  })

  it('offers scan photos after the first photo meal', async () => {
    await meal('2026-10-10')
    expect(await ids({ canSavePhotos: true })).toEqual([])
    await meal('2026-10-10', 'file:///a.jpg')
    expect(await needs({ canSavePhotos: true })).toEqual([
      { id: 'scanPhotos', key: 'scanPhotos', title: 'Keep scan photos?', detail: 'Copies photos you take in the scanner to your photo library.', action: 'Turn On' },
    ])
    expect(await ids({ canSavePhotos: false })).toEqual([])
    await setting('photos.autoSave', 'true')
    expect(await ids({ canSavePhotos: true })).toEqual([])
  })

  it('lists all five in order and caps the first view at two', async () => {
    await db.run('DELETE FROM settings')
    await weigh('2026-10-01')
    await weigh('2026-10-08')
    await meal('2026-10-10', 'file:///a.jpg')
    await meal('2026-10-11')
    await meal('2026-10-12')
    for (let i = 0; i < 21; i++) {
      const d = addDays(TODAY, -1 - i)
      if ([1, 3, 5].includes(weekdayOf(d))) {
        await db.run(`INSERT INTO exercise_entries (local_date, name, kcal, provenance, external_id, logged_at) VALUES (?,?,?,?,?,?)`, [d, 'Lift', 300, 'manual', null, 0])
      }
    }
    const items = await needs({ healthAvailable: true, canSavePhotos: true })
    expect(items.map((n) => n.id)).toEqual(['backup', 'days', 'reminders', 'health', 'scanPhotos'])
    const v = visibleNeeds(items, false)
    expect(v.shown.map((n) => n.id)).toEqual(['backup', 'days'])
    expect(v.more).toBe(3)
  })
})

describe('visibleNeeds', () => {
  const items = ['a', 'b', 'c'].map((k) => ({ id: 'backup', key: k, title: k, detail: '', action: '' }) as NeedItem)
  it('shows 2 unless expanded', () => {
    expect(visibleNeeds(items, false)).toEqual({ shown: items.slice(0, 2), more: 1 })
    expect(visibleNeeds(items, true)).toEqual({ shown: items, more: 0 })
  })
})
