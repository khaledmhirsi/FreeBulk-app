/**
 * Schema DDL.
 *
 * SPEC-accuracy-engine.md §5.3. Two databases with deliberately separate
 * lifecycles, and the separation is licensing as much as engineering:
 *
 *   nutrition.db  read-only bundled asset. ODbL/CC0 DATA, shipped as a build
 *                 artifact from its own repo on its own release cadence.
 *   user.db       writable, local, user-owned. Never mixed with the corpus.
 *
 * Keeping them apart means a nutrition-database update can never mutate a
 * historical log, and the data license never has to interact with the code
 * license.
 */

/**
 * The read-only bundled corpus.
 *
 * TWO SCHEMA DECISIONS WORTH DEFENDING:
 *
 * 1. EXACTLY ONE COMPUTATIONAL BASIS, EVER. Every row is per-100 g.
 *    `serving_size_g` and `serving_desc` are display and portion-selection
 *    metadata only. Storing per-100 g AND per-serving as parallel "the" values is
 *    precisely what invites the two to drift and visibly disagree. There is one
 *    ground-truth number per nutrient per food; every serving figure a user sees
 *    is computed on the fly and never independently stored or rounded.
 *
 * 2. Micronutrients live in a sparse EAV table rather than hundreds of mostly-NULL
 *    columns, because under 20% of Open Food Facts entries carry any micronutrient
 *    data at all.
 */
export const NUTRITION_SCHEMA = `
CREATE TABLE IF NOT EXISTS brands (
  id             INTEGER PRIMARY KEY,
  canonical_name TEXT NOT NULL,
  aliases_json   TEXT
);

CREATE TABLE IF NOT EXISTS foods (
  id                 INTEGER PRIMARY KEY,
  source             TEXT NOT NULL,
  source_id          TEXT,
  name               TEXT NOT NULL,
  brand_id           INTEGER REFERENCES brands(id),
  category           TEXT,
  prep_facet         TEXT,
  basis              TEXT NOT NULL DEFAULT 'per_100g',
  basis_confidence   TEXT NOT NULL DEFAULT 'high',
  serving_size_g     REAL,
  serving_desc       TEXT,
  barcode            TEXT,
  is_alcoholic       INTEGER NOT NULL DEFAULT 0,
  energy_kcal        REAL,
  protein_g          REAL,
  fat_g              REAL,
  sat_fat_g          REAL,
  carb_g             REAL,
  fiber_g            REAL,
  sugar_g            REAL,
  sodium_mg          REAL,
  density_g_per_ml   REAL,
  yield_factor       REAL,
  completeness_score REAL,
  popularity_rank    INTEGER,
  license            TEXT NOT NULL,
  updated_at         INTEGER
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_foods_barcode
  ON foods(barcode) WHERE barcode IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_foods_barcode_cover
  ON foods(barcode, name, brand_id, energy_kcal, protein_g, fat_g, carb_g);
CREATE INDEX IF NOT EXISTS idx_foods_popularity ON foods(popularity_rank);

CREATE TABLE IF NOT EXISTS food_micros (
  food_id       INTEGER REFERENCES foods(id),
  nutrient_code TEXT,
  amount        REAL,
  PRIMARY KEY (food_id, nutrient_code)
);

CREATE TABLE IF NOT EXISTS food_portions (
  id               INTEGER PRIMARY KEY,
  food_id          INTEGER REFERENCES foods(id),
  measure_unit     TEXT,
  modifier         TEXT,
  amount           REAL,
  gram_weight      REAL NOT NULL,
  is_fndds_default INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_portions_food ON food_portions(food_id, measure_unit);

CREATE TABLE IF NOT EXISTS food_synonyms (
  food_id      INTEGER REFERENCES foods(id),
  synonym      TEXT NOT NULL,
  synonym_type TEXT
);
CREATE INDEX IF NOT EXISTS idx_synonyms_food ON food_synonyms(food_id);

CREATE TABLE IF NOT EXISTS build_manifest (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
`

/**
 * FTS5 indexes, created separately so a build can fail loudly and specifically
 * when FTS5 is unavailable rather than failing somewhere deep in a resolver call.
 *
 * The porter tokenizer wraps unicode61 and applies English stemming
 * (eggs->egg, tomatoes->tomato, leaves->leaf), applied identically to indexed
 * content and to the query — so over-stemming (sauce->sauc) is irrelevant. It only
 * has to be internally consistent, which it is by construction.
 *
 * Word order needs no handling at all: FTS5 ANDs bareword tokens regardless of
 * order, so `chicken breast grilled` matches "Chicken, broilers or fryers, breast,
 * meat only, cooked, grilled". This is the concrete reason the system prompt
 * insists on generic-noun-first USDA-style keys — query and corpus share an idiom,
 * and BM25 rewards that.
 */
export const NUTRITION_FTS_SCHEMA = `
CREATE VIRTUAL TABLE IF NOT EXISTS food_fts USING fts5(
  name, brand, synonyms,
  content='',
  tokenize = "porter unicode61 remove_diacritics 2"
);

CREATE VIRTUAL TABLE IF NOT EXISTS food_fts_trigram USING fts5(
  name,
  content='',
  tokenize = "trigram"
);
`

/**
 * The writable user database.
 *
 * THE INVARIANT THAT PAYS FOR EVERYTHING: log_items carries a per-100 g snapshot
 * COPIED at log time. The diary never joins live to `foods`.
 *
 * If the bundled corpus is updated in a later release — corrected USDA data, a
 * merged OFF update — historical entries must not silently change. A user's
 * Tuesday breakfast total must not shift because Thursday's app update fixed a
 * typo in the almond-butter row. That is a real, easy-to-miss correctness bug
 * class in food-logging apps, and snapshotting avoids it entirely.
 *
 * `raw_model_label` is retained so a future release CAN offer an explicit,
 * user-initiated "re-resolve old entries against the improved database" — opt-in,
 * never automatic.
 */
export const USER_SCHEMA = `
CREATE TABLE IF NOT EXISTS schema_migrations (
  version    INTEGER PRIMARY KEY,
  applied_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS user_profile (
  id                  INTEGER PRIMARY KEY CHECK (id = 1),
  sex                 TEXT,
  birth_year          INTEGER,
  height_cm           REAL,
  activity_level      TEXT,
  units               TEXT NOT NULL DEFAULT 'metric',
  weight_visible      INTEGER NOT NULL DEFAULT 1,
  gamification        INTEGER NOT NULL DEFAULT 1,
  inference_path      TEXT NOT NULL DEFAULT 'none',
  created_at          INTEGER NOT NULL
);

-- Append-only. A goal change is a new row, never an UPDATE, so a historical day
-- can always be read against the target that was actually in force that day.
CREATE TABLE IF NOT EXISTS goals (
  id                INTEGER PRIMARY KEY,
  effective_from    INTEGER NOT NULL,
  goal_type         TEXT NOT NULL,
  rate_lb_per_week  REAL,
  target_kcal       REAL NOT NULL,
  target_raw_kcal   REAL NOT NULL,
  floor_applied     INTEGER NOT NULL DEFAULT 0,
  protein_g         REAL NOT NULL,
  fat_g             REAL NOT NULL,
  carbs_g           REAL NOT NULL,
  bmr               REAL NOT NULL,
  tdee              REAL NOT NULL,
  adaptive          INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS user_foods (
  id                  INTEGER PRIMARY KEY,
  name                TEXT NOT NULL,
  brand               TEXT,
  barcode             TEXT,
  basis               TEXT NOT NULL DEFAULT 'per_100g',
  serving_size_g      REAL,
  energy_kcal         REAL,
  protein_g           REAL,
  fat_g               REAL,
  carb_g              REAL,
  fiber_g             REAL,
  sugar_g             REAL,
  sodium_mg           REAL,
  source_photo_uri    TEXT,
  pending_resolution  INTEGER NOT NULL DEFAULT 0,
  created_at          INTEGER,
  synced_to_community INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS meals (
  id                     INTEGER PRIMARY KEY,
  -- Local capture time is preserved so an 11pm meal does not migrate days when
  -- the user flies across a timezone.
  logged_at              INTEGER NOT NULL,
  local_date             TEXT NOT NULL,
  meal_slot              TEXT,
  photo_uri              TEXT,
  portion_eaten_fraction REAL NOT NULL DEFAULT 1.0,
  -- IS the queue. Not a separate table: nothing to lose on app kill.
  analysis_status        TEXT NOT NULL DEFAULT 'captured',
  retry_count            INTEGER NOT NULL DEFAULT 0,
  next_retry_at          INTEGER,
  engine_id              TEXT,
  prompt_version         TEXT,
  schema_version         TEXT,
  clamp_flags_json       TEXT,
  created_at             INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_meals_date ON meals(local_date);
CREATE INDEX IF NOT EXISTS idx_meals_status ON meals(analysis_status);

CREATE TABLE IF NOT EXISTS log_items (
  id                  INTEGER PRIMARY KEY,
  meal_id             INTEGER NOT NULL REFERENCES meals(id) ON DELETE CASCADE,
  matched_food_id     INTEGER,
  matched_food_source TEXT NOT NULL,
  raw_model_label     TEXT,
  display_name        TEXT NOT NULL,
  grams               REAL NOT NULL,
  gram_pathway        TEXT NOT NULL,
  portion_source      TEXT NOT NULL,
  snap_energy_kcal    REAL,
  snap_protein_g      REAL,
  snap_fat_g          REAL,
  snap_carb_g         REAL,
  snap_fiber_g        REAL,
  snap_sugar_g        REAL,
  snap_sodium_mg      REAL,
  is_estimate         INTEGER NOT NULL DEFAULT 0,
  macros_user_edited  INTEGER NOT NULL DEFAULT 0,
  band_half_pct       REAL,
  assumptions_json    TEXT,
  sort_order          INTEGER NOT NULL DEFAULT 0,
  logged_at           INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_log_items_meal ON log_items(meal_id);

CREATE TABLE IF NOT EXISTS weight_entries (
  id         INTEGER PRIMARY KEY,
  local_date TEXT NOT NULL UNIQUE,
  weight_kg  REAL NOT NULL,
  logged_at  INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS water_entries (
  id         INTEGER PRIMARY KEY,
  local_date TEXT NOT NULL,
  ml         REAL NOT NULL,
  logged_at  INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS exercise_entries (
  id           INTEGER PRIMARY KEY,
  local_date   TEXT NOT NULL,
  name         TEXT NOT NULL,
  kcal         REAL NOT NULL,
  -- Provenance, so a workout read from Health and the same workout entered by
  -- hand are never both counted.
  provenance   TEXT NOT NULL,
  external_id  TEXT,
  logged_at    INTEGER NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_exercise_external
  ON exercise_entries(external_id) WHERE external_id IS NOT NULL;

-- Fully derivable from meals + log_items. Droppable and rebuildable with
-- identical results — that is a property test, not a hope.
CREATE TABLE IF NOT EXISTS day_summaries (
  local_date     TEXT PRIMARY KEY,
  kcal           REAL NOT NULL DEFAULT 0,
  protein_g      REAL NOT NULL DEFAULT 0,
  fat_g          REAL NOT NULL DEFAULT 0,
  carbs_g        REAL NOT NULL DEFAULT 0,
  fiber_g        REAL NOT NULL DEFAULT 0,
  sodium_mg      REAL NOT NULL DEFAULT 0,
  pending_count  INTEGER NOT NULL DEFAULT 0,
  updated_at     INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS personal_gram_priors (
  food_concept_key  TEXT PRIMARY KEY,
  ewma_ratio        REAL NOT NULL,
  ratio_variance    REAL NOT NULL,
  sample_count      INTEGER NOT NULL,
  median_grams      REAL,
  last_corrected_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS food_attribute_memory (
  food_concept_key TEXT NOT NULL,
  attribute        TEXT NOT NULL,
  value            TEXT NOT NULL,
  answer_count     INTEGER NOT NULL DEFAULT 1,
  last_answered_at INTEGER NOT NULL,
  PRIMARY KEY (food_concept_key, attribute)
);

CREATE TABLE IF NOT EXISTS user_containers (
  id          INTEGER PRIMARY KEY,
  label       TEXT NOT NULL,
  type        TEXT NOT NULL,
  usable_ml   REAL,
  diameter_mm REAL,
  created_at  INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS saved_meals (
  id             INTEGER PRIMARY KEY,
  name           TEXT NOT NULL,
  -- Stores the CORRECTED ingredient array, so relogging issues zero network
  -- requests and surfaces zero chips.
  items_json     TEXT NOT NULL,
  use_count      INTEGER NOT NULL DEFAULT 0,
  last_used_at   INTEGER,
  created_at     INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS scan_cost_ledger (
  id             INTEGER PRIMARY KEY,
  meal_id        INTEGER,
  provider       TEXT NOT NULL,
  model          TEXT NOT NULL,
  input_tokens   INTEGER NOT NULL,
  output_tokens  INTEGER NOT NULL,
  cost_usd       REAL NOT NULL,
  local_month    TEXT NOT NULL,
  created_at     INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_ledger_month ON scan_cost_ledger(local_month);

-- Content-hash keyed, so the same photo submitted twice costs nothing the second
-- time.
CREATE TABLE IF NOT EXISTS scan_cache (
  content_hash   TEXT PRIMARY KEY,
  provider       TEXT NOT NULL,
  model          TEXT NOT NULL,
  prompt_version TEXT NOT NULL,
  payload_json   TEXT NOT NULL,
  created_at     INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS consents (
  key        TEXT PRIMARY KEY,
  granted    INTEGER NOT NULL,
  granted_at INTEGER NOT NULL,
  detail     TEXT
);

CREATE TABLE IF NOT EXISTS settings (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

-- Regenerated by the eval harness. Every displayed range traces to a row here;
-- no band width is ever hardcoded in the UI.
CREATE TABLE IF NOT EXISTS accuracy_baselines (
  stratum        TEXT NOT NULL,
  pathway        TEXT NOT NULL,
  half_pct       REAL NOT NULL,
  -- 'seeded' until the golden set replaces it with 'measured'. The accuracy page
  -- shows which is which, because shipping a fabricated "measured" range would be
  -- a worse dishonesty than saying nothing.
  provenance     TEXT NOT NULL,
  sample_count   INTEGER,
  measured_at    INTEGER,
  PRIMARY KEY (stratum, pathway)
);
`

/** Current user-schema version. Bump with every migration added below. */
export const USER_SCHEMA_VERSION = 8

export interface Migration {
  version: number
  sql: string
}

/**
 * Forward-only migrations.
 *
 * Version 1 is the whole baseline schema. Every later version is additive.
 * Migration tests run forward from EVERY shipped version, because a user who
 * skipped three releases must land in the same place as one who took all of them.
 */
/**
 * v2: one-tap daily habits (creatine today; the column is free text so another
 * habit is a new value, not a new migration). One row per habit per local day:
 * ticking twice is a no-op and un-ticking is a DELETE.
 */
const HABIT_ENTRIES_V2 = `
CREATE TABLE IF NOT EXISTS habit_entries (
  local_date TEXT NOT NULL,
  habit      TEXT NOT NULL,
  done_at    INTEGER NOT NULL,
  PRIMARY KEY (local_date, habit)
);
`

/**
 * v3: intentionally a no-op. It first shipped (to development databases only)
 * as an arithmetic repair of Food Search rows whose snapshot was stored scaled
 * to the portion. Arithmetic cannot recover a row whose grams were edited later,
 * misses saved-meal copies, and shrinks correct rows, so the repair now re-reads
 * per-100 g values from the bundled corpus by food id, once per database, in
 * apps/mobile/src/data/repair-core.ts. The version number stays because
 * databases already recorded it.
 */
const FOOD_SEARCH_SNAPSHOT_NOOP_V3 = 'SELECT 1;'

/**
 * v4: foods saved from an online lookup remember where they came from.
 * Nullable columns so older rows and older backups stay valid; NULL source_url
 * rows never collide in the unique index.
 */
const USER_FOODS_SOURCE_V4 = `
ALTER TABLE user_foods ADD COLUMN source TEXT;
ALTER TABLE user_foods ADD COLUMN source_url TEXT;
ALTER TABLE user_foods ADD COLUMN fetched_at INTEGER;
CREATE UNIQUE INDEX IF NOT EXISTS user_foods_source_name ON user_foods(source_url, name);
`

/** v5: a scan draft remembers the file names of its extra photos (a JSON list; NULL for none). */
const MEALS_EXTRA_PHOTOS_V5 = 'ALTER TABLE meals ADD COLUMN extra_photos_json TEXT;'

/**
 * v6: sleep, one row per night, keyed by the local date the person woke up on.
 * Both ends are epoch ms, so the length of a night survives a time-zone change.
 */
const SLEEP_ENTRIES_V6 = `
CREATE TABLE IF NOT EXISTS sleep_entries (
  local_date TEXT NOT NULL PRIMARY KEY,
  bed_at     INTEGER NOT NULL,
  wake_at    INTEGER NOT NULL CHECK (wake_at > bed_at),
  logged_at  INTEGER NOT NULL
);
`

/**
 * v7: a lifting session in detail. The session stays one exercise_entries row (now with its
 * length in minutes); each set is a row here, in the order it was done. Deleting a workout
 * deletes its sets in the same transaction (today-core), not through a foreign key.
 */
const WORKOUT_SETS_V7 = `
CREATE TABLE IF NOT EXISTS workout_sets (
  id                INTEGER PRIMARY KEY,
  exercise_entry_id INTEGER NOT NULL,
  exercise          TEXT NOT NULL,
  exercise_order    INTEGER NOT NULL,
  set_order         INTEGER NOT NULL,
  reps              INTEGER NOT NULL,
  weight_kg         REAL NOT NULL,
  logged_at         INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_workout_sets_entry ON workout_sets(exercise_entry_id);
ALTER TABLE exercise_entries ADD COLUMN duration_min INTEGER;
`

/** v8: 1 when a person chose the meal's slot. Writers re-stamp the slot only while this is 0. */
const MEALS_SLOT_CHOSEN_V8 = 'ALTER TABLE meals ADD COLUMN slot_chosen INTEGER NOT NULL DEFAULT 0;'

export const MIGRATIONS: readonly Migration[] = [
  { version: 1, sql: USER_SCHEMA },
  { version: 2, sql: HABIT_ENTRIES_V2 },
  { version: 3, sql: FOOD_SEARCH_SNAPSHOT_NOOP_V3 },
  { version: 4, sql: USER_FOODS_SOURCE_V4 },
  { version: 5, sql: MEALS_EXTRA_PHOTOS_V5 },
  { version: 6, sql: SLEEP_ENTRIES_V6 },
  { version: 7, sql: WORKOUT_SETS_V7 },
  { version: 8, sql: MEALS_SLOT_CHOSEN_V8 },
]
