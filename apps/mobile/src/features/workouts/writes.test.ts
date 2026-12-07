import { beforeEach, describe, expect, it, vi } from 'vitest'
import { migrate, type DbAdapter } from '@nutai/db-adapter'
import { openMemoryDb } from '@nutai/db-adapter/node'
import { onLogChanged, type LogChange } from '../../data/events'
import { deleteExerciseCore } from '../../data/today-core'

/** Each sleep and workout write is one statement or one transaction, and tells the app once. */

const raw = openMemoryDb()
await migrate(raw, 0)
/** What reached the database: statements, with the transaction they ran in marked. */
const log: string[] = []
let failOn: string | null = null
function logged(d: DbAdapter, inTx: boolean): DbAdapter {
  const note = (q: string) => {
    if (failOn && q.includes(failOn)) throw new Error('write failed')
    log.push(`${inTx ? 'tx ' : ''}${q.trim().split(/\s+/).slice(0, 3).join(' ')}`)
  }
  return {
    all: (q, p) => d.all(q, p),
    get: (q, p) => d.get(q, p),
    run: async (q, p) => (note(q), d.run(q, p)),
    exec: (q) => d.exec(q),
    transaction: (fn) => d.transaction((tx) => fn(logged(tx, true))),
    close: () => d.close(),
  }
}
const h = logged(raw, false)
vi.mock('../../data/repo', () => ({ db: async () => h, latestWeightKg: async () => 80 }))

const { deleteSleep, setSleep } = await import('../sleep/sleep')
const { saveWorkout } = await import('./workouts')

const changes: LogChange[] = []
onLogChanged((c) => changes.push(c))
const workout = { name: 'Push', minutes: 45, at: new Date(2026, 11, 5, 18).getTime(), exercises: [{ name: 'Bench Press', sets: [{ reps: 8, weightKg: 60 }, { reps: 6, weightKg: 62.5 }] }] }

beforeEach(async () => {
  failOn = null
  await raw.exec('DELETE FROM workout_sets; DELETE FROM exercise_entries; DELETE FROM sleep_entries;')
  log.length = 0
  changes.length = 0
})

describe('sleep', () => {
  it('setting and clearing a night are one statement and one signal each', async () => {
    await setSleep('2026-12-05', 23 * 60, 7 * 60)
    expect(log).toEqual(['INSERT OR REPLACE'])
    expect(changes).toEqual(['habit'])
    await deleteSleep('2026-12-05')
    expect(log).toEqual(['INSERT OR REPLACE', 'DELETE FROM sleep_entries'])
    expect(changes).toEqual(['habit', 'habit'])
  })
})

describe('workouts', () => {
  it('saving a session writes the workout and its sets in one transaction and signals once', async () => {
    await saveWorkout(workout)
    expect(log).toEqual(['tx INSERT INTO exercise_entries', 'tx INSERT INTO workout_sets', 'tx INSERT INTO workout_sets'])
    expect(changes).toEqual(['exercise'])
  })

  it('a set that cannot be written saves nothing and signals nothing', async () => {
    failOn = 'INSERT INTO workout_sets'
    await expect(saveWorkout(workout)).rejects.toThrow('write failed')
    expect(await raw.all('SELECT id FROM exercise_entries')).toEqual([])
    expect(changes).toEqual([])
  })

  it('deleting a session removes its sets and the workout in one transaction', async () => {
    const id = await saveWorkout(workout)
    log.length = 0
    await deleteExerciseCore(h, id)
    expect(log).toEqual(['tx DELETE FROM workout_sets', 'tx DELETE FROM exercise_entries'])
    expect(await raw.all('SELECT id FROM workout_sets')).toEqual([])
  })
})
