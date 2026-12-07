import type { DbAdapter, SqlValue } from '@nutai/db-adapter'
import { OPEN as OPEN_SCAN, photoName } from '../scan/capture-core'

/**
 * Backup and restore — the pure core.
 *
 * ZERO React Native imports, deliberately: this module runs under bare Node in
 * the test suite against the REAL user schema, which is the only way "restore
 * works" can be a tested claim instead of a hope. The expo-facing file I/O
 * lives in backup.ts.
 *
 * The rules that are not negotiable:
 *
 *   CREDENTIALS NEVER TRAVEL. API keys live in the Keychain, out-of-band from
 *   user.db, and a plaintext JSON export is exactly where a key must not be.
 *   After a restore the user re-enters their key — the restore screen says so.
 *
 *   IMPORT REPLACES, ATOMICALLY. One transaction: delete everything, insert
 *   everything, preserving integer primary keys so meal→item foreign keys
 *   survive byte-for-byte. Half a restore is worse than no restore.
 *
 *   OLDER BACKUPS RESTORE. A column an old export lacks is left to its
 *   default, so an old backup restores into a newer app. Refused: a DOWNGRADE
 *   (newer schema or format than this build), and any table or column name the
 *   installed schema does not have — no SQL identifier ever comes from the file.
 *   Every check runs before the first DELETE.
 */

export const BACKUP_FORMAT = 'freebulk.backup'
export const LEGACY_BACKUP_FORMAT = 'nutai.backup'
export const BACKUP_FORMAT_VERSION = 1

/**
 * Exported tables, in FOREIGN-KEY-SAFE INSERT ORDER (parents before children:
 * meals before log_items). Deletion happens in the reverse of this order.
 */
export const EXPORT_TABLES = [
  'user_profile',
  'goals',
  'settings',
  'consents',
  'user_foods',
  'user_containers',
  'saved_meals',
  'personal_gram_priors',
  'food_attribute_memory',
  'weight_entries',
  'water_entries',
  'habit_entries',
  'sleep_entries',
  'exercise_entries',
  'workout_sets',
  'meals',
  'log_items',
  'scan_cost_ledger',
] as const

/**
 * Wiped on import (and by a factory reset) but never exported: derived caches
 * and device-local data that would be dead weight or a guaranteed miss on
 * another device.
 */
export const WIPE_ONLY_TABLES = ['day_summaries', 'scan_cache', 'accuracy_baselines'] as const

/**
 * `settings` keys that describe THIS device, not the user's data. They are never
 * exported, never read from a backup, and a restore leaves this phone's own rows
 * in place. Restoring any of them onto a new phone would claim something that is
 * not true there yet:
 *   health.*          Health permission is granted per device, and the write
 *                     ledger records what this phone already sent to its store.
 *   reminders.enabled notification permission is per device too. Reminders are
 *                     turned on in Profile, which is where the prompt is shown.
 *   reminders.ledger  what this phone's OS was handed and delivered (the caps
 *                     and the back-off count real notifications on this device).
 *   photos.autoSave   gallery permission is per device, so the choice is too.
 *   provider, provider_model  which key photo scan uses. Keys never travel, so the
 *                     choice that points at one must not travel either.
 *   backup.lastExportedAt  when this phone last exported; a restore keeps the phone's own value.
 *   workout.draft     the workout in progress (features/workouts/draft.ts). It is being
 *                     done on this phone; a restore must neither drop it nor bring back one
 *                     that was open when an old backup was taken.
 */
export const BACKUP_EXPORTED_KEY = 'backup.lastExportedAt'

export const DEVICE_LOCAL_SETTINGS: readonly string[] = [
  'health.intent',
  'health.writtenMeals',
  'reminders.enabled',
  'reminders.ledger',
  'photos.autoSave',
  'provider',
  'provider_model',
  'workout.draft',
  BACKUP_EXPORTED_KEY,
]

export type BackupRow = Record<string, SqlValue>

export interface BackupPayload {
  format: typeof BACKUP_FORMAT | typeof LEGACY_BACKUP_FORMAT
  format_version: number
  schema_version: number
  exported_at: number
  app_version: string
  tables: Record<string, BackupRow[]>
}

export async function buildBackupPayload(
  db: DbAdapter,
  meta: { schemaVersion: number; appVersion: string; now: number },
): Promise<BackupPayload> {
  const tables: Record<string, BackupRow[]> = {}
  for (const t of EXPORT_TABLES) {
    const rows = await db.all<BackupRow>(`SELECT * FROM ${t}`)
    tables[t] = t === 'settings' ? rows.filter((r) => !DEVICE_LOCAL_SETTINGS.includes(String(r['key']))) : rows
  }
  return {
    format: BACKUP_FORMAT,
    format_version: BACKUP_FORMAT_VERSION,
    schema_version: meta.schemaVersion,
    exported_at: meta.now,
    app_version: meta.appVersion,
    tables,
  }
}

/** lastInsertRowId can be bigint on some adapters; JSON.stringify throws on it. */
export function serializeBackup(payload: BackupPayload): string {
  return JSON.stringify(payload, (_k, v: unknown) => (typeof v === 'bigint' ? Number(v) : v))
}

export type ParseFailure = 'bad-json' | 'wrong-format'

const isPlainObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v)

/**
 * Why this payload's shape cannot be a restore, or null. Known tables only,
 * every value an array of plain objects, and a profile and goals present:
 * a backup without them would wipe the device and leave nothing to run on.
 */
export function backupShapeProblem(tables: unknown): string | null {
  if (!isPlainObject(tables)) return 'tables is not an object'
  for (const [t, rows] of Object.entries(tables)) {
    if (!(EXPORT_TABLES as readonly string[]).includes(t)) return `unknown table ${t}`
    if (!Array.isArray(rows) || !rows.every(isPlainObject)) return `table ${t} is not a list of rows`
  }
  for (const t of ['user_profile', 'goals']) {
    if (!(tables[t] as unknown[] | undefined)?.length) return `no ${t} in this backup`
  }
  return null
}

const isNewerFormat = (p: Partial<BackupPayload>) =>
  typeof p.format_version === 'number' && p.format_version > BACKUP_FORMAT_VERSION

export function parseBackup(raw: string):
  | { ok: true; payload: BackupPayload }
  | { ok: false; reason: ParseFailure } {
  let json: unknown
  try {
    json = JSON.parse(raw)
  } catch {
    return { ok: false, reason: 'bad-json' }
  }
  const p = json as Partial<BackupPayload> | null
  if (
    !p ||
    (p.format !== BACKUP_FORMAT && p.format !== LEGACY_BACKUP_FORMAT) ||
    typeof p.schema_version !== 'number' ||
    (p.format_version !== undefined && typeof p.format_version !== 'number')
  ) {
    return { ok: false, reason: 'wrong-format' }
  }
  // A newer format may be shaped differently: let import refuse it as a downgrade, which says "update the app".
  if (!isNewerFormat(p) && backupShapeProblem(p.tables) !== null) return { ok: false, reason: 'wrong-format' }
  return { ok: true, payload: p as BackupPayload }
}

export type ImportOutcome =
  | { ok: true; rowCounts: Record<string, number> }
  | { ok: false; reason: 'downgrade' }

/**
 * Wipe-then-insert inside one transaction. Throws, with nothing changed, on a
 * payload that fails validation; the restore screens show the message.
 *
 * Table names come ONLY from the static lists above and column names ONLY from
 * the installed schema (a file naming any other column is refused), which is
 * what makes the string interpolation below safe.
 */
export async function importBackupPayload(
  db: DbAdapter,
  payload: BackupPayload,
  installedSchemaVersion: number,
  /** The path of a meal photo file still on this phone, by file name, or null. Photos are not in backups. */
  photoPath: (name: string) => string | null = () => null,
): Promise<ImportOutcome> {
  if (payload.schema_version > installedSchemaVersion || isNewerFormat(payload)) {
    return { ok: false, reason: 'downgrade' }
  }
  const problem = backupShapeProblem(payload.tables)
  if (problem) throw new Error(`Not a usable backup: ${problem}.`)

  const rowCounts: Record<string, number> = {}

  // Schema introspection happens OUTSIDE the write transaction: it's metadata,
  // not part of the atomic change — and expo-sqlite is happier not mixing
  // PRAGMA reads into an exclusive transaction.
  const columnsByTable = new Map<string, Set<string>>()
  for (const t of EXPORT_TABLES) {
    const installed = await db.all<{ name: string }>(`PRAGMA table_info(${t})`)
    const cols = new Set(installed.map((c) => c.name))
    columnsByTable.set(t, cols)
    for (const row of payload.tables[t] ?? []) {
      const unknown = Object.keys(row).find((c) => !cols.has(c))
      if (unknown !== undefined) throw new Error(`Not a usable backup: unknown column ${unknown} in ${t}.`)
    }
  }

  // This phone's own state is not in the backup and must outlive the wipe: on
  // the same phone, dropping the Health write ledger would orphan every meal
  // already written to Health, with nothing left that knows to remove it.
  const deviceRows = await db.all<{ key: string; value: string }>(
    `SELECT key, value FROM settings WHERE key IN (${DEVICE_LOCAL_SETTINGS.map(() => '?').join(',')})`,
    [...DEVICE_LOCAL_SETTINGS],
  )

  await db.transaction(async (tx) => {
    // Children before parents.
    const wipeOrder: string[] = [...([...EXPORT_TABLES] as string[]).reverse(), ...WIPE_ONLY_TABLES]
    for (const t of wipeOrder) {
      try {
        await tx.run(`DELETE FROM ${t}`)
      } catch {
        // A table a future schema removed. Nothing to wipe is fine.
      }
    }

    for (const t of EXPORT_TABLES) {
      const rows = payload.tables[t]
      if (!rows || rows.length === 0) {
        rowCounts[t] = 0
        continue
      }

      const installedCols = columnsByTable.get(t) ?? new Set<string>()
      const cols = Object.keys(rows[0]!).filter((c) => installedCols.has(c))
      if (cols.length === 0) {
        rowCounts[t] = 0
        continue
      }

      const placeholders = cols.map(() => '?').join(',')
      const sql = `INSERT INTO ${t} (${cols.join(',')}) VALUES (${placeholders})`
      let n = 0
      for (const row of rows) {
        // Older backups carried device-local keys; never restore them.
        if (t === 'settings' && DEVICE_LOCAL_SETTINGS.includes(String(row['key']))) continue
        const values = cols.map((c) => {
          // Photos are not in backups. Keep the link only where the file is still on this phone
          // (the same-phone restore), pointing at the current meals folder; else an honest null.
          if (t === 'meals' && c === 'photo_uri') {
            const stored = row[c]
            const name = typeof stored === 'string' ? photoName(stored) : ''
            return name && name !== '.' && name !== '..' ? photoPath(name) : null
          }
          return row[c] ?? null
        })
        await tx.run(sql, values)
        n++
      }
      rowCounts[t] = n
    }

    // A scan still open when the backup was taken, restored where its photo is not: it could not be
    // reopened, would show as a spinner, and would mark its day incomplete until it expired.
    await tx.run(`DELETE FROM meals WHERE photo_uri IS NULL AND analysis_status IN ${OPEN_SCAN}`)

    for (const r of deviceRows) {
      await tx.run('INSERT OR REPLACE INTO settings (key, value) VALUES (?,?)', [r.key, r.value])
    }
  })

  return { ok: true, rowCounts }
}

/** Human summary for the restore preview: "142 meals · 38 weigh-ins · …" */
export function describeBackup(payload: BackupPayload): string {
  const count = (t: string) => payload.tables[t]?.length ?? 0
  const parts: string[] = []
  if (count('meals')) parts.push(`${count('meals')} meals`)
  if (count('weight_entries')) parts.push(`${count('weight_entries')} weigh-ins`)
  if (count('exercise_entries')) parts.push(`${count('exercise_entries')} workouts`)
  if (count('saved_meals')) parts.push(`${count('saved_meals')} saved foods`)
  return parts.length ? parts.join(' · ') : 'settings and goals only'
}

export type RestoreResult =
  | { kind: 'restored' }
  | { kind: 'newer' }
  /** Everything was restored, but the "setup is done" flag could not be written. */
  | { kind: 'restored-unmarked'; error: unknown }
  | { kind: 'failed'; error: unknown }

/** The import and the flag write fail for different reasons and mean different things to the user. */
export async function restoreFlow(
  runImport: () => Promise<ImportOutcome>,
  finish: () => Promise<void>,
): Promise<RestoreResult> {
  try {
    const outcome = await runImport()
    if (!outcome.ok) return { kind: 'newer' }
  } catch (error) {
    return { kind: 'failed', error }
  }
  // One retry: the import is committed, so a second write is cheap and usually enough.
  let last: unknown
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      await finish()
      return { kind: 'restored' }
    } catch (error) {
      last = error
    }
  }
  return { kind: 'restored-unmarked', error: last }
}
