import { beforeEach, describe, expect, it } from 'vitest'
import { migrate, USER_SCHEMA_VERSION, type DbAdapter } from '@nutai/db-adapter'
import { openMemoryDb } from '@nutai/db-adapter/node'
import {
  BACKUP_EXPORTED_KEY,
  DEVICE_LOCAL_SETTINGS,
  buildBackupPayload,
  describeBackup,
  EXPORT_TABLES,
  importBackupPayload,
  parseBackup,
  restoreFlow,
  serializeBackup,
  WIPE_ONLY_TABLES,
} from './backup-core'

/**
 * Backup round-trips against the REAL user schema — the same migrate() the app
 * runs. If restore can lose or corrupt data, it fails here, not on a phone.
 */

let db: DbAdapter

const NOW = 1_754_100_000_000

beforeEach(async () => {
  db = openMemoryDb()
  await db.exec('PRAGMA foreign_keys = ON;')
  await migrate(db, NOW)
})

async function seed(d: DbAdapter): Promise<void> {
  await d.run(
    `INSERT INTO user_profile (id, sex, birth_year, height_cm, units, created_at) VALUES (1,'male',2003,180,'imperial',?)`,
    [NOW],
  )
  await d.run(
    `INSERT INTO goals (effective_from, goal_type, rate_lb_per_week, target_kcal, target_raw_kcal,
                        floor_applied, protein_g, fat_g, carbs_g, bmr, tdee, adaptive)
     VALUES (?,?,?,?,?,0,?,?,?,?,?,1)`,
    [NOW, 'gain', 0.5, 3400, 3400, 180, 100, 450, 1900, 3150],
  )
  await d.run(`INSERT INTO settings (key, value) VALUES ('provider','anthropic')`)
  const meal = await d.run(
    `INSERT INTO meals (id, logged_at, local_date, meal_slot, photo_uri, portion_eaten_fraction,
                        analysis_status, engine_id, created_at)
     VALUES (77, ?, '2026-08-01', 'lunch', 'file:///tmp/cache/photo.jpg', 1.0, 'complete', 'test', ?)`,
    [NOW, NOW],
  )
  expect(Number(meal.lastInsertRowId)).toBe(77)
  await d.run(
    `INSERT INTO log_items (meal_id, matched_food_source, display_name, grams, gram_pathway,
                            portion_source, snap_energy_kcal, is_estimate, macros_user_edited,
                            sort_order, logged_at)
     VALUES (77, 'corpus', 'Chicken', 170, 'discrete_count', 'vision_model', 165, 0, 0, 0, ?)`,
    [NOW],
  )
  await d.run(`INSERT INTO weight_entries (local_date, weight_kg, logged_at) VALUES ('2026-08-01', 79.4, ?)`, [NOW])
  // Derived cache row — must be wiped on import and never exported.
  await d.run(`INSERT INTO day_summaries (local_date, kcal) VALUES ('2026-08-01', 500)`).catch(() => {})
}

async function exportOf(d: DbAdapter) {
  return buildBackupPayload(d, { schemaVersion: USER_SCHEMA_VERSION, appVersion: '0.1.0', now: NOW })
}

describe('backup round trip', () => {
  it('restores byte-equal rows with foreign keys intact', async () => {
    await seed(db)
    const payload = await exportOf(db)
    const raw = serializeBackup(payload)

    // Fresh device.
    const dst = openMemoryDb()
    await dst.exec('PRAGMA foreign_keys = ON;')
    await migrate(dst, NOW)

    const parsed = parseBackup(raw)
    expect(parsed.ok).toBe(true)
    if (!parsed.ok) return
    const outcome = await importBackupPayload(dst, parsed.payload, USER_SCHEMA_VERSION)
    expect(outcome.ok).toBe(true)

    const item = await dst.get<{ meal_id: number; display_name: string }>(
      'SELECT meal_id, display_name FROM log_items',
    )
    expect(item!.meal_id).toBe(77)
    const meal = await dst.get<{ id: number }>('SELECT id FROM meals')
    expect(meal!.id).toBe(77)
    const w = await dst.get<{ weight_kg: number }>('SELECT weight_kg FROM weight_entries')
    expect(w!.weight_kg).toBeCloseTo(79.4, 6)
  })

  it('REPLACES pre-existing data — restore is not a merge', async () => {
    await seed(db)
    const payload = await exportOf(db)

    const dst = openMemoryDb()
    await dst.exec('PRAGMA foreign_keys = ON;')
    await migrate(dst, NOW)
    await dst.run(`INSERT INTO weight_entries (local_date, weight_kg, logged_at) VALUES ('2026-07-15', 99, ?)`, [NOW])

    await importBackupPayload(dst, payload, USER_SCHEMA_VERSION)
    const rows = await dst.all('SELECT * FROM weight_entries')
    expect(rows).toHaveLength(1)
  })

  it('restoring on the same phone keeps a meal photo that is still in meals/', async () => {
    await seed(db)
    const payload = await exportOf(db)
    expect(payload.tables['meals']![0]!['photo_uri']).toContain('file://')

    const dst = openMemoryDb()
    await migrate(dst, NOW)
    await importBackupPayload(dst, payload, USER_SCHEMA_VERSION, (n) => (n === 'photo.jpg' ? 'file:///docs/meals/photo.jpg' : null))
    const meal = await dst.get<{ photo_uri: string | null }>('SELECT photo_uri FROM meals')
    expect(meal!.photo_uri).toContain('/meals/')
  })

  it('treats a photo path with no file name as no photo', async () => {
    await seed(db)
    for (const bad of ['file:///docs/meals/', 'file:///docs/meals/.', 'file:///docs/meals/..']) {
      const payload = await exportOf(db)
      payload.tables['meals']![0]!['photo_uri'] = bad
      const dst = openMemoryDb()
      await migrate(dst, NOW)
      await importBackupPayload(dst, payload, USER_SCHEMA_VERSION, () => 'file:///docs/meals/x.jpg')
      expect((await dst.get<{ photo_uri: string | null }>('SELECT photo_uri FROM meals'))!.photo_uri, bad).toBeNull()
    }
  })

  it('nulls photo_uri when the file is not on this phone (a backup restored elsewhere)', async () => {
    await seed(db)
    const payload = await exportOf(db)
    const dst = openMemoryDb()
    await migrate(dst, NOW)
    await importBackupPayload(dst, payload, USER_SCHEMA_VERSION)
    const meal = await dst.get<{ photo_uri: string | null }>('SELECT photo_uri FROM meals')
    expect(meal!.photo_uri).toBeNull()
  })

  it('a scan that was still open when the backup was taken comes back only where its photo is', async () => {
    await seed(db)
    await db.run(
      `INSERT INTO meals (logged_at, local_date, meal_slot, portion_eaten_fraction, analysis_status, photo_uri, created_at)
       VALUES (?, '2026-08-01', 'lunch', 1, 'analyzing', 'file:///docs/meals/draft.jpg', ?)`,
      [NOW, NOW],
    )
    const payload = await exportOf(db)
    const open = (d: DbAdapter) => d.all(`SELECT id FROM meals WHERE analysis_status = 'analyzing'`)

    // Another phone: no photo, so the row could only ever be a spinner nobody can open.
    const other = openMemoryDb()
    await migrate(other, NOW)
    await importBackupPayload(other, payload, USER_SCHEMA_VERSION)
    expect(await open(other)).toEqual([])
    expect((await other.all('SELECT id FROM meals')).length).toBe(payload.tables['meals']!.length - 1)

    // The same phone, photo still in meals/: the scan can be reopened.
    const same = openMemoryDb()
    await migrate(same, NOW)
    await importBackupPayload(same, payload, USER_SCHEMA_VERSION, (n) => (n === 'draft.jpg' ? 'file:///docs/meals/draft.jpg' : null))
    expect(await open(same)).toHaveLength(1)
  })

  it("restoring keeps this phone's provider setting", async () => {
    await seed(db)
    const payload = await exportOf(db)
    payload.tables['settings'] = [{ key: 'provider', value: 'openai' }, { key: 'provider_model', value: 'gpt-x' }]
    await db.run(`INSERT OR REPLACE INTO settings (key, value) VALUES ('provider','anthropic'), ('provider_model','claude-x')`)
    await importBackupPayload(db, payload, USER_SCHEMA_VERSION)
    const get = async (k: string) => (await db.get<{ value: string }>('SELECT value FROM settings WHERE key = ?', [k]))?.value
    expect(await get('provider')).toBe('anthropic')
    expect(await get('provider_model')).toBe('claude-x')
  })

  it('restoreFlow reports each outcome, retries the flag write once, and reports restored-unmarked only if both writes fail', async () => {
    const ok = async () => ({ ok: true as const, rowCounts: {} })
    const boom = async () => { throw new Error('kv') }
    expect((await restoreFlow(ok, boom)).kind).toBe('restored-unmarked')
    expect((await restoreFlow(boom, async () => {})).kind).toBe('failed')
    expect((await restoreFlow(async () => ({ ok: false, reason: 'downgrade' }), boom)).kind).toBe('newer')
    expect((await restoreFlow(ok, async () => {})).kind).toBe('restored')
    let calls = 0
    const flaky = async () => { if (calls++ === 0) throw new Error('kv') }
    expect((await restoreFlow(ok, flaky)).kind).toBe('restored')
    expect(calls).toBe(2)
  })

  it('refuses a downgrade instead of corrupting silently', async () => {
    await seed(db)
    const payload = await exportOf(db)
    payload.schema_version = USER_SCHEMA_VERSION + 5
    const outcome = await importBackupPayload(db, payload, USER_SCHEMA_VERSION)
    expect(outcome).toEqual({ ok: false, reason: 'downgrade' })
  })

  it('restores an older export that lacks a column, and refuses one naming a column this schema lacks', async () => {
    await seed(db)
    const payload = await exportOf(db)
    // Simulate an OLD export: a NULLABLE column the current schema has is
    // absent. (Columns added by later migrations must be nullable or carry a
    // DEFAULT — that discipline is what makes old backups restorable at all.)
    for (const row of payload.tables['meals']!) delete row['meal_slot']
    // Simulate a FUTURE export: a column the current schema lacks.
    const dst = openMemoryDb()
    await migrate(dst, NOW)
    const outcome = await importBackupPayload(dst, payload, USER_SCHEMA_VERSION)
    expect(outcome.ok).toBe(true)
    const w = await dst.get<{ weight_kg: number }>('SELECT weight_kg FROM weight_entries')
    expect(w!.weight_kg).toBeCloseTo(79.4, 6)

    // A column the current schema lacks is refused (a newer schema is already refused as a downgrade).
    for (const row of payload.tables['weight_entries']!) row['mystery_future_col'] = 42
    await expect(importBackupPayload(dst, payload, USER_SCHEMA_VERSION)).rejects.toThrow(/mystery_future_col/)
  })

  it('never exports derived caches, wipes them on import, never touches schema_migrations', async () => {
    await seed(db)
    const payload = await exportOf(db)
    for (const t of WIPE_ONLY_TABLES) expect(payload.tables[t]).toBeUndefined()
    expect(payload.tables['schema_migrations']).toBeUndefined()

    await importBackupPayload(db, payload, USER_SCHEMA_VERSION)
    const cache = await db.get<{ c: number }>('SELECT COUNT(*) c FROM day_summaries')
    expect(cache!.c).toBe(0)
    const mig = await db.get<{ c: number }>('SELECT COUNT(*) c FROM schema_migrations')
    expect(mig!.c).toBeGreaterThan(0)
  })

  it('rejects garbage files with named reasons', () => {
    expect(parseBackup('not json at all')).toEqual({ ok: false, reason: 'bad-json' })
    expect(parseBackup('{"some":"other file"}')).toEqual({ ok: false, reason: 'wrong-format' })
  })

  it('accepts both freebulk.backup and legacy nutai.backup formats', async () => {
    await seed(db)
    const payload = await exportOf(db)
    expect(payload.format).toBe('freebulk.backup')
    const rawFreebulk = serializeBackup(payload)
    expect(parseBackup(rawFreebulk).ok).toBe(true)

    // Legacy backup format test
    const legacyRaw = serializeBackup({ ...payload, format: 'nutai.backup' } as any)
    expect(parseBackup(legacyRaw).ok).toBe(true)
  })

  it('the wipe set exactly covers what a factory reset wipes', () => {
    // resetEverything() derives from these same lists; this pins the union.
    expect(EXPORT_TABLES.length + WIPE_ONLY_TABLES.length).toBe(21)
  })

  it('describes a backup in human terms for the restore preview', async () => {
    await seed(db)
    const payload = await exportOf(db)
    const desc = describeBackup(payload)
    expect(desc).toContain('1 meals')
    expect(desc).toContain('1 weigh-ins')
  })

  it('keeps device-local Health state out of backups, in both directions', async () => {
    await seed(db)
    await db.run(`INSERT INTO settings (key, value) VALUES ('health.intent','true'), ('health.writtenMeals','{"1":"x"}'), ('photos.autoSave','true'), ('units','metric')`)
    const payload = await buildBackupPayload(db, { schemaVersion: 1, appVersion: 't', now: 0 })
    const keys = (payload.tables['settings'] ?? []).map((r) => r['key'])
    expect(keys).toContain('units')
    for (const k of DEVICE_LOCAL_SETTINGS) expect(keys).not.toContain(k)
    expect(DEVICE_LOCAL_SETTINGS).toContain('photos.autoSave')
    expect(DEVICE_LOCAL_SETTINGS).toContain(BACKUP_EXPORTED_KEY)

    // A backup made before this rule existed still must not restore them onto another phone.
    payload.tables['settings'] = [...(payload.tables['settings'] ?? []), { key: 'health.intent', value: 'true' }]
    const dst = openMemoryDb()
    await migrate(dst, NOW)
    await importBackupPayload(dst, payload, 999)
    expect(await dst.get(`SELECT 1 FROM settings WHERE key = 'health.intent'`)).toBeFalsy()
    expect(await dst.get(`SELECT 1 FROM settings WHERE key = 'units'`)).toBeTruthy()
  })

  it('a workout in progress stays on the phone it was started on', async () => {
    await seed(db)
    await db.run(`INSERT INTO settings (key, value) VALUES ('workout.draft','{"name":"Push"}')`)
    const payload = await exportOf(db)
    expect((payload.tables['settings'] ?? []).map((r) => r['key'])).not.toContain('workout.draft')

    // A backup made before this rule still carries one: it is not restored, and this phone's own is kept.
    payload.tables['settings'] = [...(payload.tables['settings'] ?? []), { key: 'workout.draft', value: '{"name":"Old"}' }]
    const other = openMemoryDb()
    await migrate(other, NOW)
    await importBackupPayload(other, payload, USER_SCHEMA_VERSION)
    expect(await other.get(`SELECT 1 FROM settings WHERE key = 'workout.draft'`)).toBeFalsy()
    await importBackupPayload(db, payload, USER_SCHEMA_VERSION)
    expect(await db.get(`SELECT value FROM settings WHERE key = 'workout.draft'`)).toEqual({ value: '{"name":"Push"}' })
  })

  it("restoring on the same phone keeps that phone's own state, whatever the backup says", async () => {
    await seed(db)
    const payload = await exportOf(db)
    // An old backup that still carries a device-local key, with a different value.
    payload.tables['settings'] = [...(payload.tables['settings'] ?? []), { key: 'health.writtenMeals', value: '{"old":"x"}' }]

    // After the backup was taken: Health connected, a meal written to it, reminders turned on.
    const here: Record<string, string> = {
      'health.intent': 'true',
      'health.writtenMeals': '{"78":"written-after-backup"}',
      'reminders.enabled': 'true',
      'reminders.ledger': '{"planned":[],"sent":[]}',
    }
    for (const [k, v] of Object.entries(here)) {
      await db.run('INSERT OR REPLACE INTO settings (key, value) VALUES (?,?)', [k, v])
    }
    await db.run(`INSERT OR REPLACE INTO settings (key, value) VALUES ('training.weekdays','2,4')`)

    await importBackupPayload(db, payload, USER_SCHEMA_VERSION)

    const after = new Map(
      (await db.all<{ key: string; value: string }>('SELECT key, value FROM settings')).map((r) => [r.key, r.value]),
    )
    for (const [k, v] of Object.entries(here)) expect(after.get(k), k).toBe(v)
    // Everything else is replaced by the backup: this row was not in it.
    expect(after.has('training.weekdays')).toBe(false)
    expect(after.get('provider')).toBe('anthropic')
  })

  it('round-trips the habit table and every feature setting, and leaves reminder state behind', async () => {
    await seed(db)
    await db.run(`INSERT INTO habit_entries (local_date, habit, done_at) VALUES ('2026-08-01','creatine',?)`, [NOW])
    await db.run(`INSERT INTO water_entries (local_date, ml, logged_at) VALUES ('2026-08-01', 250, ?)`, [NOW])
    await db.run(`INSERT INTO sleep_entries (local_date, bed_at, wake_at, logged_at) VALUES ('2026-08-01', 1000, 2000, ?)`, [NOW])
    const lift = await db.run(
      `INSERT INTO exercise_entries (local_date, name, kcal, provenance, external_id, logged_at, duration_min) VALUES ('2026-08-01', 'Push', 250, 'manual', NULL, ?, 45)`,
      [NOW],
    )
    const liftId = Number(lift.lastInsertRowId)
    await db.run(
      `INSERT INTO workout_sets (exercise_entry_id, exercise, exercise_order, set_order, reps, weight_kg, logged_at) VALUES (?, 'Bench Press', 0, 0, 8, 62.5, ?)`,
      [liftId, NOW],
    )
    const travels: Record<string, string> = {
      'training.weekdays': '1,3,5',
      'training.eatMore': '1',
      'training.experience': 'advanced',
      'training.day.2026-08-01': '0',
      'game.creatine': 'true',
      'game.lessonsDone': '{"protein-basics":"2026-08-01"}',
      'game.xpHighWater': '420',
      'today.emphasis': 'protein',
      'streak.enabled': 'false',
      'coaching.suppressNudges': 'true',
    }
    const staysHere: Record<string, string> = {
      'reminders.enabled': 'true',
      'reminders.ledger': '{"planned":[],"sent":[{"fireAt":1,"slot":"lunch"}]}',
    }
    for (const [k, v] of Object.entries({ ...travels, ...staysHere })) {
      await db.run('INSERT OR REPLACE INTO settings (key, value) VALUES (?,?)', [k, v])
    }

    const parsed = parseBackup(serializeBackup(await exportOf(db)))
    expect(parsed.ok).toBe(true)
    if (!parsed.ok) return

    const dst = openMemoryDb()
    await migrate(dst, NOW)
    await importBackupPayload(dst, parsed.payload, USER_SCHEMA_VERSION)

    expect(await dst.all('SELECT local_date, habit, done_at FROM habit_entries')).toEqual([
      { local_date: '2026-08-01', habit: 'creatine', done_at: NOW },
    ])
    expect(await dst.get<{ ml: number }>('SELECT ml FROM water_entries')).toMatchObject({ ml: 250 })
    expect(await dst.all('SELECT * FROM sleep_entries')).toEqual([{ local_date: '2026-08-01', bed_at: 1000, wake_at: 2000, logged_at: NOW }])
    // A lifting session keeps its length and its sets, still tied to the same workout.
    expect(await dst.get('SELECT duration_min FROM exercise_entries WHERE id = ?', [liftId])).toEqual({ duration_min: 45 })
    expect(await dst.all('SELECT exercise_entry_id, exercise, exercise_order, set_order, reps, weight_kg, logged_at FROM workout_sets')).toEqual([
      { exercise_entry_id: liftId, exercise: 'Bench Press', exercise_order: 0, set_order: 0, reps: 8, weight_kg: 62.5, logged_at: NOW },
    ])
    const restored = new Map(
      (await dst.all<{ key: string; value: string }>('SELECT key, value FROM settings')).map((r) => [r.key, r.value]),
    )
    for (const [k, v] of Object.entries(travels)) expect(restored.get(k), k).toBe(v)
    for (const k of Object.keys(staysHere)) expect(restored.has(k), k).toBe(false)
  })

  it('restores a backup made before the habit table existed, and clears habits already on the device', async () => {
    await seed(db)
    const payload = await exportOf(db)
    delete payload.tables['habit_entries']
    payload.schema_version = 1

    const dst = openMemoryDb()
    await migrate(dst, NOW)
    await dst.run(`INSERT INTO habit_entries (local_date, habit, done_at) VALUES ('2026-07-01','creatine',?)`, [NOW])

    const outcome = await importBackupPayload(dst, payload, USER_SCHEMA_VERSION)
    expect(outcome).toMatchObject({ ok: true, rowCounts: { habit_entries: 0, meals: 1 } })
    expect(await dst.all('SELECT * FROM habit_entries')).toHaveLength(0)
  })

  it('covers every table in the schema: a new table must be exported or wiped, never forgotten', async () => {
    // resetEverything() and restore both walk these two lists, so a table in
    // neither would survive "erase everything" and never reach a backup.
    const tables = await db.all<{ name: string }>(
      `SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name != 'schema_migrations'`,
    )
    const known = new Set<string>([...EXPORT_TABLES, ...WIPE_ONLY_TABLES])
    expect(tables.map((t) => t.name).filter((n) => !known.has(n))).toEqual([])
  })
})

describe('backup validation happens before anything is deleted', () => {
  async function populated(): Promise<DbAdapter> {
    const d = openMemoryDb()
    await d.exec('PRAGMA foreign_keys = ON;')
    await migrate(d, NOW)
    await seed(d)
    return d
  }
  const header = '"format":"freebulk.backup","format_version":1,"schema_version":1'

  it('rejects an empty tables object: no profile is not a restore', () => {
    expect(parseBackup(`{${header},"tables":{}}`)).toEqual({ ok: false, reason: 'wrong-format' })
  })

  it('rejects a table value that is not an array of plain objects', async () => {
    const payload = await exportOf(await populated())
    expect(parseBackup(serializeBackup({ ...payload, tables: { ...payload.tables, meals: 'x' as any } }))).toEqual({ ok: false, reason: 'wrong-format' })
    expect(parseBackup(serializeBackup({ ...payload, tables: { ...payload.tables, meals: [1, null] as any } }))).toEqual({ ok: false, reason: 'wrong-format' })
    expect(parseBackup(serializeBackup({ ...payload, tables: { ...payload.tables, meals: [[1]] as any } }))).toEqual({ ok: false, reason: 'wrong-format' })
  })

  it('rejects a backup with empty user_profile or goals', async () => {
    const payload = await exportOf(await populated())
    expect(parseBackup(serializeBackup({ ...payload, tables: { ...payload.tables, goals: [] } })).ok).toBe(false)
    const noProfile = { ...payload.tables }
    delete noProfile['user_profile']
    expect(parseBackup(serializeBackup({ ...payload, tables: noProfile })).ok).toBe(false)
  })

  it('rejects unknown table names', async () => {
    const payload = await exportOf(await populated())
    expect(parseBackup(serializeBackup({ ...payload, tables: { ...payload.tables, sqlite_master: [{ a: 1 }] } })).ok).toBe(false)
  })

  it('refuses a newer format_version with the downgrade reason, and leaves data alone', async () => {
    const d = await populated()
    const payload = await exportOf(d)
    const parsed = parseBackup(serializeBackup({ ...payload, format_version: 2, tables: {} }))
    expect(parsed.ok).toBe(true)
    if (!parsed.ok) return
    expect(await importBackupPayload(d, parsed.payload, USER_SCHEMA_VERSION)).toEqual({ ok: false, reason: 'downgrade' })
    expect(await d.all('SELECT * FROM meals')).toHaveLength(1)
  })

  it('refuses unknown column names before deleting anything (no SQL identifier comes from the file)', async () => {
    const d = await populated()
    const payload = await exportOf(d)
    payload.tables['weight_entries']![0]!['x) VALUES (1); DROP TABLE meals; --'] = 1
    await expect(importBackupPayload(d, payload, USER_SCHEMA_VERSION)).rejects.toThrow(/weight_entries/)
    expect(await d.all('SELECT * FROM meals')).toHaveLength(1)
  })

  it('refuses a malformed payload handed straight to import, before deleting anything', async () => {
    const d = await populated()
    const payload = await exportOf(d)
    await expect(importBackupPayload(d, { ...payload, tables: {} }, USER_SCHEMA_VERSION)).rejects.toThrow()
    expect(await d.all('SELECT * FROM meals')).toHaveLength(1)
  })

  it('rolls the whole import back, carry-over included, when an insert fails midway', async () => {
    const d = await populated()
    await d.run(`INSERT OR REPLACE INTO settings (key, value) VALUES ('health.intent','true')`)
    const payload = await exportOf(d)
    // log_items is inserted late; a NOT NULL violation there must undo the earlier wipe and inserts.
    payload.tables['log_items']![0]!['display_name'] = null
    payload.tables['weight_entries'] = []
    await expect(importBackupPayload(d, payload, USER_SCHEMA_VERSION)).rejects.toThrow()
    expect(await d.all('SELECT * FROM weight_entries')).toHaveLength(1)
    expect(await d.all('SELECT * FROM log_items')).toHaveLength(1)
    expect(await d.get(`SELECT value FROM settings WHERE key = 'health.intent'`)).toEqual({ value: 'true' })
  })
})

describe('backup of saved foods (schema 4)', () => {
  it('imports a version 3 export into a version 4 database', async () => {
    await seed(db)
    const payload = await exportOf(db)
    payload.schema_version = 3
    for (const row of payload.tables['user_foods'] ?? []) {
      delete row['source']
      delete row['source_url']
      delete row['fetched_at']
    }
    const dst = openMemoryDb()
    await migrate(dst, NOW)
    expect((await importBackupPayload(dst, payload, USER_SCHEMA_VERSION)).ok).toBe(true)
  })

  it('round-trips a saved food with its source link', async () => {
    await seed(db)
    await db.run(
      `INSERT INTO user_foods (name, source, source_url, fetched_at, created_at) VALUES ('Wrap', 'web', 'https://x.test/w', ?, ?)`,
      [NOW, NOW],
    )
    const payload = await exportOf(db)
    const dst = openMemoryDb()
    await migrate(dst, NOW)
    await importBackupPayload(dst, JSON.parse(JSON.stringify(payload)), USER_SCHEMA_VERSION)
    expect(await dst.get('SELECT source, source_url, fetched_at FROM user_foods')).toEqual({
      source: 'web', source_url: 'https://x.test/w', fetched_at: NOW,
    })
  })
})
