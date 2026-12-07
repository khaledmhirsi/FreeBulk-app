import type { DbAdapter } from '@nutai/db-adapter'
import { isMealSlot, localDate, slotFor, stampSlot, type MealSlot } from '../data/date-utils'

/**
 * The capture queue, DB half. ZERO React Native imports — tested under Node.
 *
 * The schema has always said `meals` IS the queue ("nothing to lose on app
 * kill"), but nothing wrote to it: a scan in flight lived only in memory. Now a
 * photo scan writes a draft row the moment it starts, the row tracks the scan's
 * state, and logging COMPLETES that row instead of inserting a second one.
 *
 *   captured  → photo saved, not yet sent
 *   analyzing → sent, or analysed and waiting for review
 *   queued    → failed in a way that is worth retrying (network, timeout)
 *   failed    → failed for good (not food, unreadable label, no key)
 *   interrupted → found pending at app start, when no scan can be running
 *   complete  → logged (written by logMeal)
 *
 * captured/analyzing/queued count as "pending" (0 kcal, shown as pending) on Home.
 */

export type EngineId = 'photo-scan' | 'label-scan' | 'receipt-scan'
export type DraftStatus = 'captured' | 'analyzing' | 'queued' | 'failed' | 'interrupted'

export const MAX_SCAN_PHOTOS = 4

/** The statuses of a scan that has not been logged yet, as a SQL list. */
export const OPEN = `('captured','analyzing','queued','failed','interrupted')`

/**
 * The open draft for this photo, if any. Also matched by file name: iOS moves the app container on
 * an update, so a draft stored before it holds an old absolute path to the same `meals/` file.
 */
export async function draftForPhotoCore(h: DbAdapter, photoUri: string): Promise<number | null> {
  const tail = `/${photoName(photoUri)}`
  const row = await h.get<{ id: number }>(
    `SELECT id FROM meals WHERE (photo_uri = ? OR substr(photo_uri, -length(?)) = ?)
       AND analysis_status IN ${OPEN} ORDER BY id DESC LIMIT 1`,
    [photoUri, tail, tail],
  )
  return row?.id ?? null
}

/** The day this photo's open draft sits on (fixed when the scan started), or null when there is none. */
export async function draftDayCore(h: DbAdapter, photoUri: string): Promise<string | null> {
  const id = await draftForPhotoCore(h, photoUri)
  if (id == null) return null
  return (await h.get<{ local_date: string }>('SELECT local_date FROM meals WHERE id = ?', [id]))?.local_date ?? null
}

export interface DraftSlot {
  slot: string
  chosen: boolean
  day: string
}

/** The open draft's slot, whether it was chosen, and its day; null when the photo has none. */
export async function draftSlotCore(h: DbAdapter, photoUri: string): Promise<DraftSlot | null> {
  const id = await draftForPhotoCore(h, photoUri)
  if (id == null) return null
  const r = await h.get<{ meal_slot: string; slot_chosen: number; local_date: string }>(
    'SELECT meal_slot, slot_chosen, local_date FROM meals WHERE id = ?',
    [id],
  )
  return r ? { slot: r.meal_slot, chosen: r.slot_chosen === 1, day: r.local_date } : null
}

/** The slot Review shows: exactly what adoptDraftCore will stamp when the meal is logged at `now`. */
export function reviewSlot(override: MealSlot | null, draft: DraftSlot | null, now: number): MealSlot {
  if (override) return override
  const clock = slotFor(now) as MealSlot
  if (!draft) return clock
  if (draft.chosen) return isMealSlot(draft.slot) ? draft.slot : clock
  if (draft.day === localDate(now)) return clock
  return isMealSlot(draft.slot) ? draft.slot : clock
}

/** "Log to Today" on Review: the open draft moves to `now`, so logging it lands on that day. A chosen slot stays. */
export async function moveDraftCore(h: DbAdapter, photoUri: string, now: number): Promise<void> {
  const id = await draftForPhotoCore(h, photoUri)
  if (id == null) return
  await h.run('UPDATE meals SET logged_at = ?, local_date = ?, meal_slot = CASE WHEN slot_chosen = 1 THEN meal_slot ELSE ? END WHERE id = ?', [now, localDate(now), slotFor(now), id])
}

/** Reuse the open draft for this photo (a retry or a reopen from Home) or create one. */
export async function ensureDraftCore(
  h: DbAdapter,
  input: { photoUri: string; engineId: EngineId; now: number; loggedAt?: number; slot?: string | null },
): Promise<number> {
  const existing = await draftForPhotoCore(h, input.photoUri)
  if (existing != null) return existing
  // loggedAt: the day the meal goes on (a past day viewed on Summary); created_at stays the real time, which expiry reads.
  const at = input.loggedAt ?? input.now
  const stamp = stampSlot(at, input.slot ?? null)
  const res = await h.run(
    `INSERT INTO meals (logged_at, local_date, meal_slot, slot_chosen, photo_uri, portion_eaten_fraction,
                        analysis_status, engine_id, created_at)
     VALUES (?,?,?,?,?,1.0,'captured',?,?)`,
    [at, localDate(at), stamp.meal_slot, stamp.slot_chosen, input.photoUri, input.engineId, input.now],
  )
  return Number(res.lastInsertRowId)
}

export async function setDraftStatusCore(
  h: DbAdapter,
  id: number,
  status: DraftStatus,
  now: number,
): Promise<void> {
  if (status === 'queued') {
    // Exponential backoff for an eventual automatic flush: 1, 2, 4 … min, capped at 1 h.
    await h.run(
      `UPDATE meals SET analysis_status = 'queued', retry_count = retry_count + 1,
         next_retry_at = ? + MIN(3600000, 60000 * (1 << MIN(retry_count, 6)))
       WHERE id = ?`,
      [now, id],
    )
    return
  }
  await h.run('UPDATE meals SET analysis_status = ?, next_retry_at = NULL WHERE id = ?', [status, id])
}

/**
 * At app start: a new process has no scan running, so a draft still marked pending will never
 * finish by itself. It becomes 'interrupted' (shown as Not Finished, with Try Again), and its
 * day stops counting as pending. Returns how many were changed.
 */
export async function interruptPendingDraftsCore(h: DbAdapter): Promise<number> {
  const res = await h.run(
    `UPDATE meals SET analysis_status = 'interrupted', next_retry_at = NULL WHERE analysis_status IN ('captured','analyzing','queued')`,
  )
  return res.changes
}

/** Remove a draft that will never be logged ("Discard Scan", or one that expired). */
export async function deleteDraftCore(h: DbAdapter, id: number): Promise<void> {
  // Only an open draft. A logged meal is never deleted through this path.
  await h.run(`DELETE FROM meals WHERE id = ? AND analysis_status IN ${OPEN}`, [id])
}

/**
 * Inside logMeal's transaction: the draft this photo created, so the logged meal
 * becomes that row. Returns null when there is none (barcode, manual entry).
 */
export async function adoptDraftCore(
  tx: DbAdapter,
  photoUri: string | null,
  fields: {
    loggedAt: number
    portionEatenFraction: number
    engineId: string
    promptVersion: string | null
    schemaVersion: string | null
    clampFlagsJson: string
    /** A slot picked for this meal: set on any day. Without one, a chosen slot is kept. */
    slot?: string | null
  },
): Promise<number | null> {
  if (!photoUri) return null
  const id = await draftForPhotoCore(tx, photoUri)
  if (id == null) return null
  await tx.run(
    // Logged on a later day (a retry the next morning): the meal stays at its capture time and day.
    `UPDATE meals SET logged_at = CASE WHEN local_date = ? THEN ? ELSE logged_at END,
       meal_slot = CASE WHEN ? IS NOT NULL THEN ? WHEN slot_chosen = 1 THEN meal_slot
                        WHEN local_date = ? THEN ? ELSE meal_slot END,
       slot_chosen = CASE WHEN ? IS NOT NULL THEN 1 ELSE slot_chosen END, portion_eaten_fraction = ?,
       analysis_status = 'complete', engine_id = ?, prompt_version = ?, schema_version = ?,
       clamp_flags_json = ?, next_retry_at = NULL, extra_photos_json = NULL
     WHERE id = ?`,
    [
      localDate(fields.loggedAt),
      fields.loggedAt,
      fields.slot ?? null,
      fields.slot ?? null,
      localDate(fields.loggedAt),
      slotFor(fields.loggedAt),
      fields.slot ?? null,
      fields.portionEatenFraction,
      fields.engineId,
      fields.promptVersion,
      fields.schemaVersion,
      fields.clampFlagsJson,
      id,
    ],
  )
  return id
}

/** File names only. Anything that is not a JSON list gives []. Each entry is reduced with photoName; non-strings and empties are dropped. */
export function parseExtras(json: string | null | undefined): string[] {
  try {
    const list: unknown = JSON.parse(json ?? 'null')
    if (!Array.isArray(list)) return []
    return list.filter((x): x is string => typeof x === 'string').map(photoName).filter(Boolean)
  } catch {
    return []
  }
}

export async function setDraftExtrasCore(h: DbAdapter, id: number, photoUris: readonly string[]): Promise<void> {
  const names = photoUris.map(photoName).filter(Boolean)
  await h.run('UPDATE meals SET extra_photos_json = ? WHERE id = ?', [names.length ? JSON.stringify(names) : null, id])
}

export async function draftExtrasCore(h: DbAdapter, photoUri: string): Promise<string[]> {
  const id = await draftForPhotoCore(h, photoUri)
  if (id == null) return []
  const row = await h.get<{ extra_photos_json: string | null }>('SELECT extra_photos_json FROM meals WHERE id = ?', [id])
  return parseExtras(row?.extra_photos_json)
}

type DraftPhotos = { photo_uri: string | null; extra_photos_json: string | null }
const namesOf = (r: DraftPhotos): string[] => [...(r.photo_uri ? [photoName(r.photo_uri)] : []), ...parseExtras(r.extra_photos_json)]

/** How long an unlogged draft is kept before it expires. */
export const DRAFT_TTL_MS = 48 * 3_600_000

/**
 * Drop drafts nobody came back to. An open draft counts as "pending" for its
 * day, and a day with pending entries is excluded from the adaptive average and
 * from rollover — so an abandoned scan would silently mark that day incomplete
 * forever. Returns the photo file names so the caller can delete the files.
 */
export async function expireStaleDraftsCore(h: DbAdapter, now: number): Promise<string[]> {
  const stale = await h.all<DraftPhotos & { id: number }>(
    `SELECT id, photo_uri, extra_photos_json FROM meals WHERE analysis_status IN ${OPEN} AND created_at < ?`,
    [now - DRAFT_TTL_MS],
  )
  for (const r of stale) await deleteDraftCore(h, r.id)
  return stale.flatMap(namesOf)
}

/** Receipt mode is gone: an open receipt draft can never finish, so drop it. A logged receipt meal is untouched. */
export async function discardRemovedModeDraftsCore(h: DbAdapter): Promise<string[]> {
  const rows = await h.all<DraftPhotos & { id: number }>(
    `SELECT id, photo_uri, extra_photos_json FROM meals WHERE analysis_status IN ${OPEN} AND engine_id = 'receipt-scan'`,
  )
  for (const r of rows) await deleteDraftCore(h, r.id)
  return rows.flatMap(namesOf)
}

/** The last path segment, query and fragment stripped. */
export const photoName = (uri: string): string => (uri.split(/[?#]/)[0] ?? '').split('/').pop() ?? ''

/**
 * When a stored photo was written, for the orphan sweep: the later of its modification time and the
 * `<ms>-` prefix `persistCapture` names it with (a copied gallery file can keep its old modification time).
 * An unreadable time, or a number in the name past `now`, counts as now so the file is kept.
 */
export function photoWrittenAt(uri: string, lastModified: number | null, now: number): number {
  const named = Number(/^(\d+)-/.exec(photoName(uri))?.[1] ?? 0)
  if (lastModified == null || named > now) return now
  return Math.max(lastModified, named)
}

/** A file younger than this is never an orphan: a capture is copied in a moment before its draft row exists. */
export const ORPHAN_MIN_AGE_MS = 3_600_000

/**
 * Photo files no meal row points at. Matched by file NAME, never full path: the
 * stored value is an absolute URI and iOS can move the app container on an
 * update, so a path match would call every photo an orphan. Delete is never done
 * at meal-delete time because Undo restores the row.
 */
export async function orphanPhotosCore(
  h: DbAdapter,
  files: { uri: string; modifiedAt: number }[],
  now: number,
): Promise<string[]> {
  if (!files.length) return []
  const rows = await h.all<DraftPhotos>(
    'SELECT photo_uri, extra_photos_json FROM meals WHERE photo_uri IS NOT NULL OR extra_photos_json IS NOT NULL',
  )
  const used = new Set(rows.flatMap(namesOf))
  return files.filter((f) => f.modifiedAt < now - ORPHAN_MIN_AGE_MS && !used.has(photoName(f.uri))).map((f) => f.uri)
}

/** The longest edge of a photo kept with a meal. The copy sent to the AI provider has its own size (orchestrator `preprocess`). */
export const STORED_PHOTO_EDGE = 1600

/** What to resize a stored photo to, or null when it is already small enough (so it is never encoded twice). */
export function storedPhotoResize(width: number, height: number): { width: number } | { height: number } | null {
  if (!(Math.max(width, height) > STORED_PHOTO_EDGE)) return null
  return width >= height ? { width: STORED_PHOTO_EDGE } : { height: STORED_PHOTO_EDGE }
}
