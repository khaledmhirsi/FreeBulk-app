import { describe, expect, it } from 'vitest'
import { detectCapabilities, migrate, currentVersion, MIGRATIONS, USER_SCHEMA_VERSION, NUTRITION_SCHEMA, NUTRITION_FTS_SCHEMA } from './index.js'
import { openMemoryDb } from './node.js'

const NOW = 1_753_900_000_000

describe('capabilities are detected, never assumed', () => {
  it('confirms FTS5 and the trigram tokenizer are available', async () => {
    const db = openMemoryDb()
    const caps = await detectCapabilities(db)
    // FTS5 is REQUIRED. If this ever fails, the M0.5 gate says switch to
    // op-sqlite here and nowhere later.
    expect(caps.fts5).toBe(true)
    expect(caps.fts5Trigram).toBe(true)
    expect(caps.sqliteVersion).toMatch(/^\d+\.\d+/)
    await db.close()
  })
})

describe('migrations', () => {
  it('brings an empty database to the current version', async () => {
    const db = openMemoryDb()
    const r = await migrate(db, NOW)
    expect(r.from).toBe(0)
    expect(r.to).toBe(USER_SCHEMA_VERSION)
    expect(r.applied).toContain(1)
    await db.close()
  })

  it('is idempotent — running twice applies nothing the second time', async () => {
    const db = openMemoryDb()
    await migrate(db, NOW)
    const second = await migrate(db, NOW)
    expect(second.applied).toEqual([])
    expect(second.to).toBe(USER_SCHEMA_VERSION)
    await db.close()
  })

  it('records the version it reached', async () => {
    const db = openMemoryDb()
    await migrate(db, NOW)
    expect(await currentVersion(db)).toBe(USER_SCHEMA_VERSION)
    await db.close()
  })

  it('creates every table the app depends on', async () => {
    const db = openMemoryDb()
    await migrate(db, NOW)
    const rows = await db.all<{ name: string }>(
      "SELECT name FROM sqlite_master WHERE type='table'",
    )
    const names = new Set(rows.map((r) => r.name))
    for (const t of [
      'user_profile', 'goals', 'meals', 'log_items', 'weight_entries', 'water_entries',
      'exercise_entries', 'day_summaries', 'personal_gram_priors', 'food_attribute_memory',
      'user_containers', 'saved_meals', 'scan_cost_ledger', 'scan_cache', 'consents',
      'settings', 'accuracy_baselines', 'user_foods', 'habit_entries', 'sleep_entries', 'workout_sets',
    ]) {
      expect(names, `missing table ${t}`).toContain(t)
    }
    await db.close()
  })
})

describe('migration v2: habit_entries', () => {
  it('upgrades a v1 database in place and keeps its rows', async () => {
    const db = openMemoryDb()
    // A database exactly as version 1 left it.
    await db.exec(MIGRATIONS[0]!.sql)
    await db.run('INSERT INTO schema_migrations (version, applied_at) VALUES (1, ?)', [NOW])
    await db.run("INSERT INTO settings (key, value) VALUES ('units', 'metric')")

    const r = await migrate(db, NOW)
    expect(r.from).toBe(1)
    expect(r.applied).toEqual([2, 3, 4, 5, 6, 7, 8])
    expect(await db.all('SELECT * FROM settings')).toHaveLength(1)

    await db.run("INSERT INTO habit_entries (local_date, habit, done_at) VALUES ('2026-11-27', 'creatine', ?)", [NOW])
    // One row per habit per day: a second tick cannot double-count.
    await expect(
      db.run("INSERT INTO habit_entries (local_date, habit, done_at) VALUES ('2026-11-27', 'creatine', ?)", [NOW]),
    ).rejects.toThrow()
    await db.close()
  })

  it('lists migrations in strictly increasing order ending at the current version', () => {
    const versions = MIGRATIONS.map((m) => m.version)
    expect(versions).toEqual([...versions].sort((a, b) => a - b))
    expect(new Set(versions).size).toBe(versions.length)
    expect(versions.at(-1)).toBe(USER_SCHEMA_VERSION)
  })
})

describe('migration v3: a recorded no-op', () => {
  it('applies on a v2 database without touching log_items', async () => {
    const db = openMemoryDb()
    for (const m of MIGRATIONS.filter((x) => x.version <= 2)) {
      await db.exec(m.sql)
      await db.run('INSERT INTO schema_migrations (version, applied_at) VALUES (?, ?)', [m.version, NOW])
    }
    const meal = await db.run(
      "INSERT INTO meals (logged_at, local_date, analysis_status, created_at) VALUES (?, '2026-11-26', 'complete', ?)",
      [NOW, NOW],
    )
    await db.run(
      `INSERT INTO log_items (meal_id, matched_food_source, display_name, grams, gram_pathway, portion_source,
                              snap_energy_kcal, logged_at)
       VALUES (?, 'corpus', 'Chicken breast', 150, 'fndds_standard_portion', 'db_search', 247.5, ?)`,
      [Number(meal.lastInsertRowId), NOW],
    )
    const before = await db.all('SELECT * FROM log_items')
    expect((await migrate(db, NOW)).applied).toEqual([3, 4, 5, 6, 7, 8])
    expect(await db.all('SELECT * FROM log_items')).toEqual(before)
    await db.close()
  })
})

describe('migration v4: saved foods carry their source', () => {
  it.each([1, 2, 3])('reaches version 4 from version %i with the new columns', async (from) => {
    const db = openMemoryDb()
    for (const m of MIGRATIONS.filter((x) => x.version <= from)) {
      await db.exec(m.sql)
      await db.run('INSERT INTO schema_migrations (version, applied_at) VALUES (?, ?)', [m.version, NOW])
    }
    await migrate(db, NOW)
    expect(await currentVersion(db)).toBe(USER_SCHEMA_VERSION)
    const cols = (await db.all<{ name: string }>('PRAGMA table_info(user_foods)')).map((c) => c.name)
    expect(cols).toEqual(expect.arrayContaining(['source', 'source_url', 'fetched_at']))
    await db.close()
  })
})

describe('migration v5: a draft remembers its extra photos', () => {
  it.each([1, 2, 3, 4])('reaches version 5 from version %i with extra_photos_json', async (from) => {
    const db = openMemoryDb()
    for (const m of MIGRATIONS.filter((x) => x.version <= from)) {
      await db.exec(m.sql)
      await db.run('INSERT INTO schema_migrations (version, applied_at) VALUES (?, ?)', [m.version, NOW])
    }
    await db.run('INSERT INTO meals (logged_at, local_date, analysis_status, created_at) VALUES (?,?,?,?)', [NOW, '2026-07-31', 'complete', NOW])
    await migrate(db, NOW)
    expect(await currentVersion(db)).toBe(USER_SCHEMA_VERSION)
    const cols = (await db.all<{ name: string }>('PRAGMA table_info(meals)')).map((c) => c.name)
    expect(cols).toContain('extra_photos_json')
    expect((await db.get<{ extra_photos_json: string | null }>('SELECT extra_photos_json FROM meals'))!.extra_photos_json).toBeNull()
    await db.close()
  })
})

describe('migration v6: one sleep entry per night', () => {
  it.each([1, 2, 3, 4, 5])('reaches version 6 from version %i and keeps one row per wake date', async (from) => {
    const db = openMemoryDb()
    for (const m of MIGRATIONS.filter((x) => x.version <= from)) {
      await db.exec(m.sql)
      await db.run('INSERT INTO schema_migrations (version, applied_at) VALUES (?, ?)', [m.version, NOW])
    }
    await db.run("INSERT INTO settings (key, value) VALUES ('units', 'metric')")
    await migrate(db, NOW)
    expect(await currentVersion(db)).toBe(USER_SCHEMA_VERSION)
    expect(await db.all('SELECT * FROM settings')).toHaveLength(1)

    const insert = 'INSERT INTO sleep_entries (local_date, bed_at, wake_at, logged_at) VALUES (?,?,?,?)'
    await db.run(insert, ['2026-12-05', 1000, 2000, NOW])
    // The wake date is the key: a second night on it is refused, and a night must end after it starts.
    await expect(db.run(insert, ['2026-12-05', 1500, 2500, NOW])).rejects.toThrow()
    await expect(db.run(insert, ['2026-12-06', 2000, 2000, NOW])).rejects.toThrow()
    await db.close()
  })

  it('can run twice: the statement itself is idempotent', async () => {
    const db = openMemoryDb()
    await migrate(db, NOW)
    await db.run('INSERT INTO sleep_entries (local_date, bed_at, wake_at, logged_at) VALUES (?,?,?,?)', ['2026-12-05', 1000, 2000, NOW])
    await db.exec(MIGRATIONS.find((m) => m.version === 6)!.sql)
    expect(await db.all('SELECT local_date FROM sleep_entries')).toHaveLength(1)
    await db.close()
  })
})

describe('migration v7: the sets of a lifting session', () => {
  const workout = `INSERT INTO exercise_entries (local_date, name, kcal, provenance, external_id, logged_at) VALUES ('2026-12-01', 'Push', 200, 'manual', NULL, ?)`

  it.each([1, 2, 3, 4, 5, 6])('reaches version 7 from version %i and keeps the workouts already logged', async (from) => {
    const db = openMemoryDb()
    for (const m of MIGRATIONS.filter((x) => x.version <= from)) {
      await db.exec(m.sql)
      await db.run('INSERT INTO schema_migrations (version, applied_at) VALUES (?, ?)', [m.version, NOW])
    }
    await db.run(workout, [NOW])
    expect((await migrate(db, NOW)).to).toBe(USER_SCHEMA_VERSION)

    // An older workout has no duration; a new one can carry it.
    expect(await db.get('SELECT name, kcal, duration_min FROM exercise_entries')).toEqual({ name: 'Push', kcal: 200, duration_min: null })
    await db.run('UPDATE exercise_entries SET duration_min = 45')
    await db.run(
      'INSERT INTO workout_sets (exercise_entry_id, exercise, exercise_order, set_order, reps, weight_kg, logged_at) VALUES (1, ?, 0, 0, 8, 62.5, ?)',
      ['Bench Press', NOW],
    )
    expect(await db.get('SELECT exercise, reps, weight_kg FROM workout_sets')).toEqual({ exercise: 'Bench Press', reps: 8, weight_kg: 62.5 })
    const indexes = (await db.all<{ name: string }>("SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name = 'workout_sets'")).map((i) => i.name)
    expect(indexes).toContain('idx_workout_sets_entry')
    await db.close()
  })

  it('is applied once: a second run changes nothing', async () => {
    const db = openMemoryDb()
    await migrate(db, NOW)
    await db.run(workout, [NOW])
    expect((await migrate(db, NOW + 1)).applied).toEqual([])
    expect(await db.all('SELECT id FROM exercise_entries')).toHaveLength(1)
    await db.close()
  })
})

describe('migration v8: a chosen meal slot', () => {
  it.each([1, 2, 3, 4, 5, 6, 7])('reaches version 8 from version %i, and an older meal has no chosen slot', async (from) => {
    const db = openMemoryDb()
    for (const m of MIGRATIONS.filter((x) => x.version <= from)) {
      await db.exec(m.sql)
      await db.run('INSERT INTO schema_migrations (version, applied_at) VALUES (?, ?)', [m.version, NOW])
    }
    await db.run("INSERT INTO meals (logged_at, local_date, analysis_status, created_at) VALUES (?, '2026-12-06', 'complete', ?)", [NOW, NOW])
    expect((await migrate(db, NOW)).to).toBe(8)

    expect(await db.get('SELECT slot_chosen FROM meals')).toEqual({ slot_chosen: 0 })
    await db.run('UPDATE meals SET slot_chosen = 1')
    expect(await db.get('SELECT slot_chosen FROM meals')).toEqual({ slot_chosen: 1 })
    await db.close()
  })

  it('is applied once: a second run changes nothing', async () => {
    const db = openMemoryDb()
    await migrate(db, NOW)
    expect((await migrate(db, NOW + 1)).applied).toEqual([])
    await db.close()
  })
})

describe('transactions', () => {
  it('rolls back completely when the body throws', async () => {
    const db = openMemoryDb()
    await migrate(db, NOW)

    await expect(
      db.transaction(async (tx) => {
        await tx.run(
          'INSERT INTO meals (logged_at, local_date, analysis_status, created_at) VALUES (?,?,?,?)',
          [NOW, '2026-07-31', 'complete', NOW],
        )
        throw new Error('boom')
      }),
    ).rejects.toThrow('boom')

    // A half-written meal is worse than no meal: the diary invariant is that
    // totals are derivable from the rows, and a partial ingredient array
    // satisfies that invariant while being silently wrong.
    const meals = await db.all('SELECT * FROM meals')
    expect(meals).toHaveLength(0)
    await db.close()
  })

  it('commits when the body succeeds', async () => {
    const db = openMemoryDb()
    await migrate(db, NOW)
    await db.transaction(async (tx) => {
      await tx.run(
        'INSERT INTO meals (logged_at, local_date, analysis_status, created_at) VALUES (?,?,?,?)',
        [NOW, '2026-07-31', 'complete', NOW],
      )
    })
    expect(await db.all('SELECT * FROM meals')).toHaveLength(1)
    await db.close()
  })
})

describe('the nutrition corpus schema', () => {
  it('builds and enforces one barcode per food', async () => {
    const db = openMemoryDb()
    await db.exec(NUTRITION_SCHEMA)
    await db.run(
      "INSERT INTO foods (id,source,name,barcode,license,energy_kcal) VALUES (1,'fdc_branded','Bar','012345678905','CC0',400)",
    )
    await expect(
      db.run(
        "INSERT INTO foods (id,source,name,barcode,license,energy_kcal) VALUES (2,'off','Other Bar','012345678905','ODbL',410)",
      ),
    ).rejects.toThrow()
    await db.close()
  })

  it('allows many rows with no barcode, since generic foods have none', async () => {
    const db = openMemoryDb()
    await db.exec(NUTRITION_SCHEMA)
    await db.run("INSERT INTO foods (id,source,name,license) VALUES (1,'fdc_sr_legacy','Apple, raw','CC0')")
    await db.run("INSERT INTO foods (id,source,name,license) VALUES (2,'fdc_sr_legacy','Pear, raw','CC0')")
    expect(await db.all('SELECT id FROM foods')).toHaveLength(2)
    await db.close()
  })

  it('records the license per row, because the corpus mixes CC0 and ODbL', async () => {
    const db = openMemoryDb()
    await db.exec(NUTRITION_SCHEMA)
    await db.run("INSERT INTO foods (id,source,name,license) VALUES (1,'fdc_branded','A','CC0')")
    await db.run("INSERT INTO foods (id,source,name,license) VALUES (2,'off','B','ODbL')")
    const licenses = await db.all<{ license: string }>('SELECT DISTINCT license FROM foods ORDER BY license')
    expect(licenses.map((l) => l.license)).toEqual(['CC0', 'ODbL'])
    await db.close()
  })

  it('supports the FTS5 index the resolver depends on', async () => {
    const db = openMemoryDb()
    await db.exec(NUTRITION_SCHEMA)
    await db.exec(NUTRITION_FTS_SCHEMA)
    await db.run("INSERT INTO food_fts (rowid,name,brand,synonyms) VALUES (1,?,?,?)", [
      'Chicken, broilers or fryers, breast, meat only, cooked, grilled', '', '',
    ])
    // Word order needs no handling: FTS5 ANDs bareword tokens regardless of order.
    const hits = await db.all("SELECT rowid FROM food_fts WHERE food_fts MATCH 'chicken breast grilled'")
    expect(hits).toHaveLength(1)
    await db.close()
  })

  it('stems plurals through the porter tokenizer rather than in app code', async () => {
    const db = openMemoryDb()
    await db.exec(NUTRITION_SCHEMA)
    await db.exec(NUTRITION_FTS_SCHEMA)
    await db.run("INSERT INTO food_fts (rowid,name,brand,synonyms) VALUES (1,?,?,?)", [
      'Tomato, red, ripe, raw', '', '',
    ])
    const hits = await db.all("SELECT rowid FROM food_fts WHERE food_fts MATCH 'tomatoes'")
    expect(hits).toHaveLength(1)
    await db.close()
  })
})

describe('the snapshot invariant', () => {
  it('leaves a logged entry untouched when the corpus row changes', async () => {
    const db = openMemoryDb()
    await migrate(db, NOW)
    await db.exec(NUTRITION_SCHEMA)

    await db.run("INSERT INTO foods (id,source,name,license,energy_kcal) VALUES (1,'fdc','Almond butter','CC0',614)")
    await db.run(
      'INSERT INTO meals (id,logged_at,local_date,analysis_status,created_at) VALUES (1,?,?,?,?)',
      [NOW, '2026-07-31', 'complete', NOW],
    )
    await db.run(
      `INSERT INTO log_items
        (meal_id, matched_food_id, matched_food_source, display_name, grams,
         gram_pathway, portion_source, snap_energy_kcal, logged_at)
       VALUES (1,1,'foods','Almond butter',32,'model_guess','model_estimate',614,?)`,
      [NOW],
    )

    // A later release corrects a typo in the corpus row.
    await db.run('UPDATE foods SET energy_kcal = 598 WHERE id = 1')

    // Tuesday's breakfast must not move.
    const item = await db.get<{ snap_energy_kcal: number }>(
      'SELECT snap_energy_kcal FROM log_items WHERE meal_id = 1',
    )
    expect(item?.snap_energy_kcal).toBe(614)
    await db.close()
  })
})
