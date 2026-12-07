import type { DbAdapter, RunResult, SqlValue } from '@nutai/db-adapter'
import Constants from 'expo-constants'
import * as SQLite from 'expo-sqlite'
import Storage from 'expo-sqlite/kv-store'

/**
 * The expo-sqlite implementation of the shared DbAdapter interface.
 *
 * This file lives in apps/mobile and NOT in @nutai/db-adapter, deliberately.
 * `packages/*` must stay importable under bare Node with zero React Native
 * surface (PLAN.md §4.1) so the eval harness can run the real pipeline; an
 * `import 'expo-sqlite'` in that package would fail the node-purity gate. This
 * app is the only place allowed to hold React Native imports.
 *
 * The Node implementation lives at @nutai/db-adapter/node. Both satisfy the same
 * interface, which is what makes "it worked in the harness" mean something on
 * device.
 */
class ExpoDbAdapter implements DbAdapter {
  constructor(private readonly db: SQLite.SQLiteDatabase) {}

  async all<T = Record<string, SqlValue>>(sql: string, params: readonly SqlValue[] = []): Promise<T[]> {
    return (await this.db.getAllAsync(sql, params as SQLite.SQLiteBindValue[])) as T[]
  }

  async get<T = Record<string, SqlValue>>(sql: string, params: readonly SqlValue[] = []): Promise<T | null> {
    return ((await this.db.getFirstAsync(sql, params as SQLite.SQLiteBindValue[])) as T | null) ?? null
  }

  async run(sql: string, params: readonly SqlValue[] = []): Promise<RunResult> {
    const r = await this.db.runAsync(sql, params as SQLite.SQLiteBindValue[])
    return { changes: r.changes, lastInsertRowId: r.lastInsertRowId }
  }

  async exec(sql: string): Promise<void> {
    await this.db.execAsync(sql)
  }

  /**
   * One transaction at a time. withTransactionAsync is BEGIN / task / COMMIT on this
   * one shared connection, so an overlapping second BEGIN fails and its ROLLBACK
   * cancels the first. Each waits for the previous one to settle; a failure does
   * not block the next.
   */
  private queue: Promise<unknown> = Promise.resolve()

  async transaction<T>(fn: (tx: DbAdapter) => Promise<T>): Promise<T> {
    const run = this.queue.then(async () => {
      let result!: T
      await this.db.withTransactionAsync(async () => {
        result = await fn(this.joined())
      })
      return result
    })
    this.queue = run.catch(() => undefined)
    return run
  }

  /** The body's handle: a transaction opened through it joins the open one instead of queueing behind it (a deadlock). */
  private joined(): DbAdapter {
    const tx = Object.create(this) as ExpoDbAdapter
    tx.transaction = (fn) => fn(tx)
    return tx
  }

  async close(): Promise<void> {
    await this.db.closeAsync()
  }
}

/** The writable user database. */
export async function openUserDb(): Promise<DbAdapter> {
  const db = await SQLite.openDatabaseAsync('user.db', { useNewConnection: true })
  // Onboarding writes through its own connection; wait for a lock instead of
  // failing with SQLITE_BUSY when the app's main connection is mid-write.
  await db.execAsync('PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;')
  return new ExpoDbAdapter(db)
}

/**
 * The read-only bundled nutrition corpus.
 *
 * The 4.7 MB artifact built by tools/nutrition-data ships as an app asset and is
 * copied into the SQLite directory, because FTS5 needs a real writable path for
 * its temporary files. The app never writes to it: the copy exists for SQLite's
 * benefit, not ours, and a corpus update replaces the file wholesale (`openCorpus`).
 *
 * WITHOUT THE COPY the app opens an EMPTY database of the same name, and every
 * food silently falls to the AI-estimate path, which looks exactly like a
 * resolver bug while actually being a missing asset. Hence `nutritionCorpusInfo`
 * below, so that failure is legible rather than mysterious.
 */
let nutritionOpening: Promise<DbAdapter> | null = null

/** kv-store, not user.db: which bundled corpus (app.config.ts `extra.corpus`) this phone's copy was checked against. */
const CORPUS_KEY = 'nutrition.corpus'

/** The phone's side of `openCorpus`, so the rule is tested under Node. */
export interface CorpusIo {
  stored(): Promise<string | null>
  store(id: string): Promise<void>
  /** Copies the bundled file into the SQLite directory. Without `force`, a file already there is left alone. */
  copy(force: boolean): Promise<void>
  open(): Promise<DbAdapter>
}

/**
 * Opens the phone's copy of the bundled corpus, making it this build's first.
 *
 * `bundled` names the file this build ships. The copy is replaced when the phone's was made from
 * another one (an app update with a rebuilt corpus), and when it is not whole: a first copy that
 * failed left an empty database that every later launch took for the corpus. A copy is marked only
 * after it was checked, so one that failed or was cut short is tried again at the next start.
 * Re-copying 4.7 MB on every cold start would be a delay for nothing, so the usual launch copies nothing.
 */
export async function openCorpus(bundled: string, io: CorpusIo): Promise<DbAdapter> {
  const marked = (await io.stored().catch(() => null)) === bundled
  // Second pass only for a marked file that turns out missing or broken.
  for (let force = !marked; ; force = true) {
    // A copy that fails (disk full) leaves what was there; the open below still works.
    await io.copy(force).catch(() => undefined)
    const db = await io.open()
    if (await corpusIntact(db)) {
      if (!marked) await io.store(bundled).catch(() => undefined)
      return db
    }
    // Not repaired on this launch: the next one checks and copies again.
    if (force) return db
    await db.close().catch(() => undefined)
  }
}

/** True when the file holds every food and portion its own manifest counts: a missing, empty or cut-short copy fails this. */
async function corpusIntact(db: DbAdapter): Promise<boolean> {
  try {
    const manifest = new Map((await db.all<{ key: string; value: string }>('SELECT key, value FROM build_manifest')).map((r) => [r.key, r.value]))
    const { foods, portions } = await nutritionCorpusInfo(db)
    return foods > 0 && String(foods) === manifest.get('food_count') && String(portions) === manifest.get('portion_count')
  } catch {
    return false
  }
}

/**
 * One shared read-only connection. Every scan, search keystroke and "did you
 * mean" pick used to open a NEW connection and never close it.
 */
export function openNutritionDb(): Promise<DbAdapter> {
  nutritionOpening ??= openCorpus(String(Constants.expoConfig?.extra?.corpus ?? 'unknown'), {
    stored: () => Storage.getItem(CORPUS_KEY),
    store: (id) => Storage.setItem(CORPUS_KEY, id),
    copy: (force) =>
      SQLite.importDatabaseFromAssetAsync('nutrition.db', { assetId: require('../../assets/nutrition.db'), forceOverwrite: force }),
    open: async () =>
      new ExpoDbAdapter(
        await SQLite.openDatabaseAsync('nutrition.db', {
          useNewConnection: true,
          // On close, expo-sqlite finalizes every open statement, including FTS5's own
          // internal ones, and sqlite3_close then finalizes those again (a use-after-free
          // reproduced under AddressSanitizer). The app closes this database only to replace a
          // broken copy, before any search has run; leaving FTS5 to finalize its own avoids it.
          finalizeUnusedStatementsBeforeClosing: false,
        }),
      ),
  }).catch((e: unknown) => {
    nutritionOpening = null
    throw e
  })
  return nutritionOpening
}

/**
 * Confirm the corpus actually arrived.
 *
 * A build shipped without the asset answers every query with zero rows, which is
 * indistinguishable at the UI from "no match found". Surfacing the row count
 * turns a silent, confusing failure into an obvious one.
 */
export async function nutritionCorpusInfo(
  db: DbAdapter,
): Promise<{ foods: number; portions: number; builtAt: string | null }> {
  try {
    const foods = await db.get<{ c: number }>('SELECT COUNT(*) c FROM foods')
    const portions = await db.get<{ c: number }>('SELECT COUNT(*) c FROM food_portions')
    const built = await db.get<{ value: string }>(
      "SELECT value FROM build_manifest WHERE key = 'built_at'",
    )
    return { foods: foods?.c ?? 0, portions: portions?.c ?? 0, builtAt: built?.value ?? null }
  } catch {
    return { foods: 0, portions: 0, builtAt: null }
  }
}
