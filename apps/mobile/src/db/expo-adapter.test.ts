import { describe, expect, it, vi } from 'vitest'
import type { DbAdapter } from '@nutai/db-adapter'
import { openMemoryDb } from '@nutai/db-adapter/node'

/** expo-sqlite's real behaviour on one shared connection: BEGIN, task, COMMIT, ROLLBACK on error. */
const log: string[] = []
const fake = {
  execAsync: async (sql: string) => void log.push(sql),
  runAsync: async (sql: string) => (log.push(sql), { changes: 1, lastInsertRowId: 1 }),
  getAllAsync: async () => [],
  getFirstAsync: async () => null,
  closeAsync: async () => undefined,
  async withTransactionAsync(task: () => Promise<void>) {
    log.push('BEGIN')
    try {
      await task()
      log.push('COMMIT')
    } catch (e) {
      log.push('ROLLBACK')
      throw e
    }
  },
}
vi.mock('expo-sqlite', () => ({ openDatabaseAsync: async () => fake }))
vi.mock('expo-sqlite/kv-store', () => ({ default: {} }))
vi.mock('expo-constants', () => ({ default: {} }))

const { openCorpus, openUserDb } = await import('./expo-adapter')
const tick = () => new Promise((r) => setTimeout(r, 0))

describe('ExpoDbAdapter.transaction', () => {
  it('runs overlapping transactions one after the other; a failure does not poison the queue', async () => {
    const db = await openUserDb()
    log.length = 0
    const a = db.transaction(async (tx) => {
      await tx.run('a1')
      await tick()
      await tx.run('a2')
      return 'a'
    })
    const b = db.transaction(async (tx) => {
      await tx.run('b1')
      throw new Error('b failed')
    })
    const c = db.transaction(async (tx) => {
      await tx.run('c1')
      return 'c'
    })
    const [ra, rb, rc] = await Promise.allSettled([a, b, c])
    expect(ra).toEqual({ status: 'fulfilled', value: 'a' })
    expect(rb.status === 'rejected' && (rb.reason as Error).message).toBe('b failed')
    expect(rc).toEqual({ status: 'fulfilled', value: 'c' })
    expect(log).toEqual(['BEGIN', 'a1', 'a2', 'COMMIT', 'BEGIN', 'b1', 'ROLLBACK', 'BEGIN', 'c1', 'COMMIT'])
  })

  it('a transaction opened inside another joins it instead of deadlocking', async () => {
    const db = await openUserDb()
    log.length = 0
    const out = await db.transaction(async (tx) => tx.transaction(async (inner) => (await inner.run('x'), 'done')))
    expect(out).toBe('done')
    expect(log).toEqual(['BEGIN', 'x', 'COMMIT'])
  })
})

/**
 * A phone's SQLite directory (at most one nutrition.db, described by `file`), the corpus the app
 * ships (`bundle`), and the kv-store marker. `open` gives a real SQLite database with that content;
 * a missing file opens empty, as expo-sqlite creates it.
 */
interface CorpusFile {
  builtAt: string
  foods: number
  /** What the file's own manifest says it holds; more than `foods` is a copy that was cut short. */
  claims: number
}
function phone(start: { file: CorpusFile | null; marker: string | null }) {
  const bundle: CorpusFile = { builtAt: 'B', foods: 3, claims: 3 }
  const state = { ...start, copies: [] as boolean[], copyFails: false, cutShort: false }
  const io = {
    stored: async () => state.marker,
    store: async (id: string) => void (state.marker = id),
    copy: async (force: boolean) => {
      state.copies.push(force)
      if (state.file && !force) return
      if (state.copyFails) throw new Error('disk full')
      state.file = state.cutShort ? { ...bundle, foods: 1 } : bundle
    },
    open: async (): Promise<DbAdapter> => {
      const db = openMemoryDb()
      const f = state.file
      if (!f) return db
      await db.exec('CREATE TABLE build_manifest (key TEXT PRIMARY KEY, value TEXT); CREATE TABLE foods (id INTEGER PRIMARY KEY); CREATE TABLE food_portions (id INTEGER PRIMARY KEY);')
      for (const [k, v] of [['built_at', f.builtAt], ['food_count', String(f.claims)], ['portion_count', '1']]) await db.run('INSERT INTO build_manifest VALUES (?,?)', [k!, v!])
      for (let i = 0; i < f.foods; i++) await db.run('INSERT INTO foods DEFAULT VALUES')
      await db.run('INSERT INTO food_portions DEFAULT VALUES')
      return db
    },
  }
  return { state, io }
}
const builtAt = async (db: DbAdapter) => (await db.get<{ value: string }>("SELECT value FROM build_manifest WHERE key = 'built_at'").catch(() => null))?.value ?? null

describe('openCorpus', () => {
  const OLD: CorpusFile = { builtAt: 'A', foods: 2, claims: 2 }

  it('first launch: copies the bundled corpus and remembers which one it is', async () => {
    const { state, io } = phone({ file: null, marker: null })
    expect(await builtAt(await openCorpus('B', io))).toBe('B')
    expect(state.marker).toBe('B')
  })

  it('an app update that ships another corpus replaces the copy on the phone', async () => {
    const { state, io } = phone({ file: OLD, marker: 'A' })
    expect(await builtAt(await openCorpus('B', io))).toBe('B')
    expect(state.marker).toBe('B')
  })

  it('a phone that installed before the marker existed gets this build’s corpus once', async () => {
    const { state, io } = phone({ file: OLD, marker: null })
    expect(await builtAt(await openCorpus('B', io))).toBe('B')
    expect(state.copies).toEqual([true])
  })

  it('the usual launch copies nothing: the file is this build’s and whole', async () => {
    const { state, io } = phone({ file: { builtAt: 'B', foods: 3, claims: 3 }, marker: 'B' })
    expect(await builtAt(await openCorpus('B', io))).toBe('B')
    expect(state.copies).toEqual([false])
  })

  it('a first copy that failed is repaired at the next start instead of staying empty', async () => {
    const { state, io } = phone({ file: null, marker: null })
    state.copyFails = true
    expect(await builtAt(await openCorpus('B', io))).toBeNull() // opens empty, as before
    expect(state.marker).toBeNull()
    state.copyFails = false
    expect(await builtAt(await openCorpus('B', io))).toBe('B')
    expect(state.marker).toBe('B')
  })

  it('a copy that was cut short is not remembered as good, and the next start replaces it', async () => {
    const { state, io } = phone({ file: null, marker: null })
    state.cutShort = true
    await openCorpus('B', io)
    expect(state.marker).toBeNull()
    state.cutShort = false
    const db = await openCorpus('B', io)
    expect((await db.get<{ n: number }>('SELECT COUNT(*) AS n FROM foods'))?.n).toBe(3)
    expect(state.marker).toBe('B')
  })

  it('a file that went missing or broke after a good copy is replaced, marker or not', async () => {
    const { state, io } = phone({ file: { builtAt: 'B', foods: 1, claims: 3 }, marker: 'B' })
    const db = await openCorpus('B', io)
    expect((await db.get<{ n: number }>('SELECT COUNT(*) AS n FROM foods'))?.n).toBe(3)
    expect(state.copies).toEqual([false, true])
  })
})
