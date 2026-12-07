import { beforeEach, describe, expect, it } from 'vitest'
import { migrate, type DbAdapter } from '@nutai/db-adapter'
import { openMemoryDb } from '@nutai/db-adapter/node'
import { dayTotalsCore } from '../data/today-core'
import { DRAFT_TTL_MS, adoptDraftCore, deleteDraftCore, draftDayCore, draftForPhotoCore, discardRemovedModeDraftsCore, draftExtrasCore, draftSlotCore, ensureDraftCore, reviewSlot, expireStaleDraftsCore, interruptPendingDraftsCore, moveDraftCore, ORPHAN_MIN_AGE_MS, orphanPhotosCore, parseExtras, photoName, photoWrittenAt, setDraftExtrasCore, setDraftStatusCore, storedPhotoResize } from './capture-core'

let db: DbAdapter
const NOW = new Date(2026, 9, 16, 12, 30).getTime()
const PHOTO = 'file:///docs/meals/1.jpg'

beforeEach(async () => {
  db = openMemoryDb()
  await db.exec('PRAGMA foreign_keys = ON;')
  await migrate(db, NOW)
})

const status = async (id: number) =>
  (await db.get<{ analysis_status: string; retry_count: number; next_retry_at: number | null }>(
    'SELECT analysis_status, retry_count, next_retry_at FROM meals WHERE id = ?',
    [id],
  ))!

describe('capture queue', () => {
  it('writes a pending draft the moment a scan starts — 0 kcal, counted as pending', async () => {
    const id = await ensureDraftCore(db, { photoUri: PHOTO, engineId: 'photo-scan', now: NOW })
    expect((await status(id)).analysis_status).toBe('captured')
    const t = await dayTotalsCore(db, '2026-10-16')
    expect(t.pendingCount).toBe(1)
    expect(t.kcal).toBe(0)
  })

  it('reuses the open draft on retry or reopen instead of creating another', async () => {
    const a = await ensureDraftCore(db, { photoUri: PHOTO, engineId: 'photo-scan', now: NOW })
    await setDraftStatusCore(db, a, 'failed', NOW)
    const b = await ensureDraftCore(db, { photoUri: PHOTO, engineId: 'photo-scan', now: NOW + 1000 })
    expect(b).toBe(a)
  })

  it('finds the draft after an iOS update moved the app container (same file name, new path)', async () => {
    const before = 'file:///var/mobile/Containers/Data/Application/OLD/Documents/meals/1700000000000-ab12cd.jpg'
    const after = 'file:///var/mobile/Containers/Data/Application/NEW/Documents/meals/1700000000000-ab12cd.jpg'
    const a = await ensureDraftCore(db, { photoUri: before, engineId: 'photo-scan', now: NOW })
    expect(await draftForPhotoCore(db, after)).toBe(a)
    expect(await ensureDraftCore(db, { photoUri: after, engineId: 'photo-scan', now: NOW + 1000 })).toBe(a)
    expect(await draftForPhotoCore(db, 'file:///other/meals/x1700000000000-ab12cd.jpg')).toBe(null)
  })

  it('"Log to Today" moves a draft whose day was fixed at the shutter, and logging then lands on today', async () => {
    const pastDay = new Date(2026, 9, 10, 12, 30).getTime()
    const id = await ensureDraftCore(db, { photoUri: PHOTO, engineId: 'photo-scan', now: NOW, loggedAt: pastDay })
    expect(await draftDayCore(db, PHOTO)).toBe('2026-10-10')
    await moveDraftCore(db, PHOTO, NOW)
    expect(await draftDayCore(db, PHOTO)).toBe('2026-10-16')
    await adoptDraftCore(db, PHOTO, { loggedAt: NOW + 60_000, portionEatenFraction: 1, engineId: 'photo-scan', promptVersion: null, schemaVersion: null, clampFlagsJson: '[]' })
    const row = await db.get<{ logged_at: number; local_date: string; analysis_status: string }>('SELECT logged_at, local_date, analysis_status FROM meals WHERE id = ?', [id])
    expect(row).toEqual({ logged_at: NOW + 60_000, local_date: '2026-10-16', analysis_status: 'complete' })
    // A photo with no draft: nothing to move, nothing thrown.
    await moveDraftCore(db, 'file:///docs/meals/none.jpg', NOW)
  })

  it('at app start no scan is running: every pending draft becomes interrupted, and its day stops being pending', async () => {
    const ids: number[] = []
    for (const [i, s] of (['captured', 'analyzing', 'queued', 'failed'] as const).entries()) {
      const id = await ensureDraftCore(db, { photoUri: `file:///docs/meals/${i}.jpg`, engineId: 'photo-scan', now: NOW })
      if (s !== 'captured') await setDraftStatusCore(db, id, s, NOW)
      ids.push(id)
    }
    await db.run(`INSERT INTO meals (logged_at, local_date, analysis_status, created_at) VALUES (?, '2026-10-16', 'complete', ?)`, [NOW, NOW])
    expect((await dayTotalsCore(db, '2026-10-16')).pendingCount).toBe(3)

    expect(await interruptPendingDraftsCore(db)).toBe(3)
    const statuses = await db.all<{ analysis_status: string }>('SELECT analysis_status FROM meals ORDER BY id')
    expect(statuses.map((r) => r.analysis_status)).toEqual(['interrupted', 'interrupted', 'interrupted', 'failed', 'complete'])
    expect((await dayTotalsCore(db, '2026-10-16')).pendingCount).toBe(0)
    expect(await interruptPendingDraftsCore(db)).toBe(0)

    // Still an open draft: Try Again reuses it, logging completes it, Discard deletes it.
    expect(await ensureDraftCore(db, { photoUri: 'file:///docs/meals/0.jpg', engineId: 'photo-scan', now: NOW + 1 })).toBe(ids[0])
    await deleteDraftCore(db, ids[1]!)
    expect(await draftForPhotoCore(db, 'file:///docs/meals/1.jpg')).toBeNull()
  })

  it('backs off a retryable failure', async () => {
    const id = await ensureDraftCore(db, { photoUri: PHOTO, engineId: 'photo-scan', now: NOW })
    await setDraftStatusCore(db, id, 'queued', NOW)
    const first = await status(id)
    await setDraftStatusCore(db, id, 'queued', NOW)
    const second = await status(id)
    expect(first).toMatchObject({ analysis_status: 'queued', retry_count: 1 })
    expect(second.retry_count).toBe(2)
    expect(second.next_retry_at! - NOW).toBeGreaterThan(first.next_retry_at! - NOW)
  })

  it('logging completes the draft — the meal is never listed twice', async () => {
    const id = await ensureDraftCore(db, { photoUri: PHOTO, engineId: 'photo-scan', now: NOW })
    const adopted = await adoptDraftCore(db, PHOTO, {
      loggedAt: NOW + 60_000,
      portionEatenFraction: 1,
      engineId: 'nutai-pipeline-v1',
      promptVersion: 'p1',
      schemaVersion: 's1',
      clampFlagsJson: '[]',
    })
    expect(adopted).toBe(id)
    expect((await status(id)).analysis_status).toBe('complete')
    expect((await db.get<{ c: number }>('SELECT COUNT(*) c FROM meals'))!.c).toBe(1)
    expect(await draftForPhotoCore(db, PHOTO)).toBeNull()
  })

  it('a scan retried and logged the next morning stays on the day it was captured', async () => {
    const id = await ensureDraftCore(db, { photoUri: PHOTO, engineId: 'photo-scan', now: NOW })
    const nextMorning = new Date(2026, 9, 17, 8, 0).getTime()
    await adoptDraftCore(db, PHOTO, { loggedAt: nextMorning, portionEatenFraction: 1, engineId: 'x', promptVersion: null, schemaVersion: null, clampFlagsJson: '[]' })
    expect(await db.get('SELECT logged_at, local_date, meal_slot FROM meals WHERE id = ?', [id])).toEqual({
      logged_at: NOW,
      local_date: '2026-10-16',
      meal_slot: 'lunch',
    })
  })

  it('has nothing to adopt for barcode or manual logs', async () => {
    expect(await adoptDraftCore(db, null, { loggedAt: NOW, portionEatenFraction: 1, engineId: 'x', promptVersion: null, schemaVersion: null, clampFlagsJson: '[]' })).toBeNull()
  })

  it('discarding removes an open draft but can never delete a logged meal', async () => {
    const id = await ensureDraftCore(db, { photoUri: PHOTO, engineId: 'photo-scan', now: NOW })
    await db.run(`UPDATE meals SET analysis_status = 'complete' WHERE id = ?`, [id])
    await deleteDraftCore(db, id)
    expect(await db.get('SELECT id FROM meals WHERE id = ?', [id])).toBeTruthy()

    const open = await ensureDraftCore(db, { photoUri: 'file:///docs/meals/2.jpg', engineId: 'label-scan', now: NOW })
    await deleteDraftCore(db, open)
    expect(await db.get('SELECT id FROM meals WHERE id = ?', [open])).toBeFalsy()
  })

  it('expires abandoned drafts so they stop marking their day incomplete', async () => {
    const old = await ensureDraftCore(db, { photoUri: 'file:///docs/meals/old.jpg', engineId: 'photo-scan', now: NOW - DRAFT_TTL_MS - 1 })
    const fresh = await ensureDraftCore(db, { photoUri: PHOTO, engineId: 'photo-scan', now: NOW })
    const uris = await expireStaleDraftsCore(db, NOW)
    expect(uris).toEqual(['old.jpg'])
    expect(await db.get('SELECT id FROM meals WHERE id = ?', [old])).toBeFalsy()
    expect(await db.get('SELECT id FROM meals WHERE id = ?', [fresh])).toBeTruthy()
  })
})

describe('extra photos', () => {
  const column = async (id: number) =>
    (await db.get<{ extra_photos_json: string | null }>('SELECT extra_photos_json FROM meals WHERE id = ?', [id]))!.extra_photos_json

  it('parseExtras keeps names only and never throws', () => {
    expect(parseExtras(null)).toEqual([])
    expect(parseExtras('not json')).toEqual([])
    expect(parseExtras('{"a":1}')).toEqual([])
    expect(parseExtras('["/old/container/meals/1-a.jpg", "../x.jpg", 5, ""]')).toEqual(['1-a.jpg', 'x.jpg'])
  })

  it('round-trips names, stores NULL for none, and gives [] without an open draft', async () => {
    expect(await draftExtrasCore(db, PHOTO)).toEqual([])
    const id = await ensureDraftCore(db, { photoUri: PHOTO, engineId: 'photo-scan', now: NOW })
    await setDraftExtrasCore(db, id, ['file:///docs/meals/b.jpg', 'file:///docs/meals/c.jpg'])
    expect(await draftExtrasCore(db, PHOTO)).toEqual(['b.jpg', 'c.jpg'])
    await setDraftExtrasCore(db, id, [])
    expect(await column(id)).toBeNull()
  })

  it('expiry returns the first photo and both extras by name', async () => {
    const id = await ensureDraftCore(db, { photoUri: 'file:///docs/meals/old.jpg', engineId: 'photo-scan', now: NOW - DRAFT_TTL_MS - 1 })
    await setDraftExtrasCore(db, id, ['file:///docs/meals/e1.jpg', 'file:///docs/meals/e2.jpg'])
    expect(await expireStaleDraftsCore(db, NOW)).toEqual(['old.jpg', 'e1.jpg', 'e2.jpg'])
  })

  it('removed-mode discard returns extras too', async () => {
    const id = await ensureDraftCore(db, { photoUri: 'file:///docs/meals/r.jpg', engineId: 'receipt-scan', now: NOW })
    await setDraftExtrasCore(db, id, ['file:///docs/meals/r2.jpg'])
    expect(await discardRemovedModeDraftsCore(db)).toEqual(['r.jpg', 'r2.jpg'])
  })

  it('orphan sweep keeps a file named only in a draft extras', async () => {
    const id = await ensureDraftCore(db, { photoUri: 'file:///docs/meals/a.jpg', engineId: 'photo-scan', now: NOW })
    await setDraftExtrasCore(db, id, ['file:///docs/meals/b.jpg'])
    const old = (n: string) => ({ uri: 'file:///docs/meals/' + n, modifiedAt: NOW - 2 * ORPHAN_MIN_AGE_MS })
    expect(await orphanPhotosCore(db, [old('b.jpg'), old('z.jpg')], NOW)).toEqual(['file:///docs/meals/z.jpg'])
  })

  it('adopting the draft clears the column', async () => {
    const id = await ensureDraftCore(db, { photoUri: PHOTO, engineId: 'photo-scan', now: NOW })
    await setDraftExtrasCore(db, id, ['file:///docs/meals/b.jpg'])
    await adoptDraftCore(db, PHOTO, { loggedAt: NOW, portionEatenFraction: 1, engineId: 'x', promptVersion: null, schemaVersion: null, clampFlagsJson: '[]' })
    expect(await column(id)).toBeNull()
  })

  it('a photo-scan on a photo with an open label-scan draft reuses that draft', async () => {
    const label = await ensureDraftCore(db, { photoUri: PHOTO, engineId: 'label-scan', now: NOW })
    expect(await ensureDraftCore(db, { photoUri: PHOTO, engineId: 'photo-scan', now: NOW + 1 })).toBe(label)
  })
})

describe('a scan on a past day', () => {
  it('goes on the viewed day but expires by when it was made, so it survives the next launch', async () => {
    const threeDaysBack = NOW - 3 * 86_400_000
    const id = await ensureDraftCore(db, { photoUri: PHOTO, engineId: 'photo-scan', now: NOW, loggedAt: threeDaysBack })
    const row = await db.get<{ local_date: string; logged_at: number; created_at: number }>(
      'SELECT local_date, logged_at, created_at FROM meals WHERE id = ?',
      [id],
    )
    expect(row).toEqual({ local_date: '2026-10-13', logged_at: threeDaysBack, created_at: NOW })
    expect(await expireStaleDraftsCore(db, NOW + 3_600_000)).toEqual([])
    expect(await db.get('SELECT id FROM meals WHERE id = ?', [id])).toBeTruthy()
  })

  it('Review reads the day from the draft, fixed when the scan started', async () => {
    expect(await draftDayCore(db, PHOTO)).toBeNull()
    await ensureDraftCore(db, { photoUri: PHOTO, engineId: 'photo-scan', now: NOW, loggedAt: NOW - 3 * 86_400_000 })
    expect(await draftDayCore(db, PHOTO)).toBe('2026-10-13')
  })
})

describe('removed modes', () => {
  it('discards an open receipt draft at launch but never a logged receipt meal', async () => {
    const receiptPhoto = 'file:///docs/meals/receipt.jpg'
    const open = await ensureDraftCore(db, { photoUri: receiptPhoto, engineId: 'receipt-scan', now: NOW })
    const logged = await ensureDraftCore(db, { photoUri: 'file:///docs/meals/logged.jpg', engineId: 'receipt-scan', now: NOW })
    await db.run("UPDATE meals SET analysis_status = 'complete' WHERE id = ?", [logged])
    const photo = await ensureDraftCore(db, { photoUri: PHOTO, engineId: 'photo-scan', now: NOW })

    expect(await discardRemovedModeDraftsCore(db)).toEqual(['receipt.jpg'])
    expect(await db.get('SELECT id FROM meals WHERE id = ?', [open])).toBeFalsy()
    expect(await db.get('SELECT id FROM meals WHERE id = ?', [logged])).toBeTruthy()
    expect(await db.get('SELECT id FROM meals WHERE id = ?', [photo])).toBeTruthy()
  })
})

describe('orphan photos', () => {
  const H = 3_600_000
  const dir = 'file:///docs/meals/'
  const file = (name: string, ageMs: number) => ({ uri: dir + name, modifiedAt: NOW - ageMs })
  const complete = (uri: string) =>
    db.run(
      `INSERT INTO meals (logged_at, local_date, photo_uri, portion_eaten_fraction, analysis_status, created_at)
       VALUES (?,?,?,1.0,'complete',?)`,
      [NOW, '2026-10-16', uri, NOW],
    )

  it('keeps a file a logged meal uses', async () => {
    await complete(dir + 'a.jpg')
    expect(await orphanPhotosCore(db, [file('a.jpg', 2 * H)], NOW)).toEqual([])
  })

  it('keeps a file an open draft uses', async () => {
    await ensureDraftCore(db, { photoUri: dir + 'a.jpg', engineId: 'photo-scan', now: NOW })
    expect(await orphanPhotosCore(db, [file('a.jpg', 2 * H)], NOW)).toEqual([])
  })

  it('returns an unreferenced file older than the floor', async () => {
    expect(await orphanPhotosCore(db, [file('a.jpg', 2 * H)], NOW)).toEqual([dir + 'a.jpg'])
  })

  it('keeps an unreferenced file younger than the floor', async () => {
    expect(ORPHAN_MIN_AGE_MS).toBe(H)
    expect(await orphanPhotosCore(db, [file('a.jpg', 10 * 60_000)], NOW)).toEqual([])
  })

  it('returns nothing for no files', async () => {
    expect(await orphanPhotosCore(db, [], NOW)).toEqual([])
  })

  it('matches by file name, so a moved app container keeps every photo', async () => {
    await complete('file:///old-container/Documents/meals/1.jpg')
    const moved = { uri: 'file:///new-container/Documents/meals/1.jpg', modifiedAt: NOW - 2 * H }
    expect(await orphanPhotosCore(db, [moved], NOW)).toEqual([])
  })

  it('photoName is the last path segment without query or fragment', () => {
    expect(photoName('file:///a/b/1.jpg?x=1')).toBe('1.jpg')
    expect(photoName('file:///a/b/2.jpg#f')).toBe('2.jpg')
  })
})

describe('photoWrittenAt', () => {
  const H = 3_600_000
  const dir = 'file:///docs/meals/'
  it('uses the copy time in the name when the file keeps an older modification time', () =>
    expect(photoWrittenAt(`${dir}${NOW - 60_000}-ab12cd.jpg`, NOW - 30 * 24 * H, NOW)).toBe(NOW - 60_000))
  it('uses the modification time when it is the later one', () =>
    expect(photoWrittenAt(`${dir}${NOW - 5 * H}-ab12cd.jpg`, NOW - 2 * H, NOW)).toBe(NOW - 2 * H))
  it('uses the modification time for a name without a number', () =>
    expect(photoWrittenAt(`${dir}photo.jpg`, NOW - 2 * H, NOW)).toBe(NOW - 2 * H))
  it('treats a future or absurd number in the name as now, so the file is kept', () => {
    expect(photoWrittenAt(`${dir}${NOW + H}-ab12cd.jpg`, NOW - 2 * H, NOW)).toBe(NOW)
    expect(photoWrittenAt(`${dir}99999999999999999999-ab12cd.jpg`, NOW - 2 * H, NOW)).toBe(NOW)
  })
  it('treats an unreadable modification time as now', () => expect(photoWrittenAt(`${dir}photo.jpg`, null, NOW)).toBe(NOW))
})

describe('storedPhotoResize', () => {
  it('brings the longest edge of a camera photo down to 1600 px, landscape or portrait', () => {
    expect(storedPhotoResize(4032, 3024)).toEqual({ width: 1600 })
    expect(storedPhotoResize(3024, 4032)).toEqual({ height: 1600 })
    expect(storedPhotoResize(4000, 4000)).toEqual({ width: 1600 })
  })
  it('leaves a photo that is already that small alone, so it is never encoded twice', () => {
    expect(storedPhotoResize(1600, 1200)).toBeNull()
    expect(storedPhotoResize(1200, 1600)).toBeNull()
    expect(storedPhotoResize(640, 480)).toBeNull()
  })
})

describe('chosen meal slot on a draft', () => {
  const DEC_NOW = new Date(2026, 11, 7, 19, 40).getTime()
  const MORNING = new Date(2026, 11, 7, 8).getTime()
  const fields = { portionEatenFraction: 1, engineId: 'x', promptVersion: null, schemaVersion: null, clampFlagsJson: '[]' }
  const read = (id: number) => db.get('SELECT meal_slot, slot_chosen FROM meals WHERE id = ?', [id])
  const draft = (slot?: string | null) => ensureDraftCore(db, { photoUri: PHOTO, engineId: 'photo-scan', now: DEC_NOW, ...(slot !== undefined ? { slot } : {}) })

  it('stamps a given slot as chosen, else the clock slot', async () => {
    expect(await read(await draft('lunch'))).toEqual({ meal_slot: 'lunch', slot_chosen: 1 })
    await db.run('DELETE FROM meals')
    expect(await read(await draft())).toEqual({ meal_slot: 'dinner', slot_chosen: 0 })
  })

  it('moving the draft re-stamps the slot only when it was not chosen', async () => {
    const id = await draft('lunch')
    await moveDraftCore(db, PHOTO, MORNING)
    expect(await read(id)).toEqual({ meal_slot: 'lunch', slot_chosen: 1 })
    await db.run('DELETE FROM meals')
    const id2 = await draft()
    await moveDraftCore(db, PHOTO, MORNING)
    expect(await read(id2)).toEqual({ meal_slot: 'breakfast', slot_chosen: 0 })
  })

  it('logging keeps a chosen slot, sets a given one, and re-stamps an unchosen one on the same day', async () => {
    const id = await draft('lunch')
    await adoptDraftCore(db, PHOTO, { ...fields, loggedAt: DEC_NOW })
    expect(await read(id)).toEqual({ meal_slot: 'lunch', slot_chosen: 1 })

    await db.run('DELETE FROM meals')
    const id2 = await draft()
    await adoptDraftCore(db, PHOTO, { ...fields, loggedAt: DEC_NOW, slot: 'snack' })
    expect(await read(id2)).toEqual({ meal_slot: 'snack', slot_chosen: 1 })

    await db.run('DELETE FROM meals')
    const id3 = await ensureDraftCore(db, { photoUri: PHOTO, engineId: 'photo-scan', now: DEC_NOW, loggedAt: MORNING })
    await adoptDraftCore(db, PHOTO, { ...fields, loggedAt: DEC_NOW })
    expect(await read(id3)).toEqual({ meal_slot: 'dinner', slot_chosen: 0 })
  })

  it('a given slot applies on a later day too', async () => {
    const id = await draft()
    await adoptDraftCore(db, PHOTO, { ...fields, loggedAt: DEC_NOW + 86_400_000, slot: 'breakfast' })
    expect(await read(id)).toEqual({ meal_slot: 'breakfast', slot_chosen: 1 })
  })

  it('draftSlotCore reads the open draft slot, null when there is none', async () => {
    await draft('lunch')
    expect(await draftSlotCore(db, PHOTO)).toEqual({ slot: 'lunch', chosen: true, day: '2026-12-07' })
    expect(await draftSlotCore(db, 'file:///docs/meals/none.jpg')).toBeNull()
  })
})

describe('reviewSlot mirrors what logging stamps', () => {
  const DEC_NOW = new Date(2026, 11, 7, 19, 40).getTime()
  const day = '2026-12-07'
  it('an override wins', () => expect(reviewSlot('snack', { slot: 'lunch', chosen: true, day }, DEC_NOW)).toBe('snack'))
  it('no draft gives the clock slot', () => expect(reviewSlot(null, null, DEC_NOW)).toBe('dinner'))
  it('an unchosen same-day draft follows the clock, across a boundary too', () => {
    expect(reviewSlot(null, { slot: 'dinner', chosen: false, day }, DEC_NOW)).toBe('dinner')
    expect(reviewSlot(null, { slot: 'lunch', chosen: false, day }, DEC_NOW)).toBe('dinner')
  })
  it('a chosen draft keeps its slot', () => expect(reviewSlot(null, { slot: 'lunch', chosen: true, day }, DEC_NOW)).toBe('lunch'))
  it('an unchosen draft on another day keeps its stamped slot', () => expect(reviewSlot(null, { slot: 'breakfast', chosen: false, day: '2026-12-05' }, DEC_NOW)).toBe('breakfast'))
  it('an unknown stored slot falls back to the clock', () => expect(reviewSlot(null, { slot: 'brunch', chosen: true, day }, DEC_NOW)).toBe('dinner'))
})
