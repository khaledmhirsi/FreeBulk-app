import { Directory, File, Paths } from 'expo-file-system'
import * as ImageManipulator from 'expo-image-manipulator'
import { logNow } from '../data/log-day'
import { logSlot } from '../data/log-slot'
import { db } from '../data/repo'
import { MEALS_DIR } from '../data/erase-core'
import { emitLogChanged } from '../data/events'
import {
  deleteDraftCore,
  discardRemovedModeDraftsCore,
  draftDayCore,
  draftExtrasCore,
  draftSlotCore,
  draftForPhotoCore,
  ensureDraftCore,
  expireStaleDraftsCore,
  interruptPendingDraftsCore,
  moveDraftCore,
  orphanPhotosCore,
  photoName,
  photoWrittenAt,
  setDraftExtrasCore,
  setDraftStatusCore,
  storedPhotoResize,
  type DraftSlot,
  type DraftStatus,
  type EngineId,
} from './capture-core'

/**
 * The capture queue, device half: a camera temp file is not durable (the OS
 * clears it), so a scan's photo is copied into the app's documents directory
 * before anything else happens. A failure to copy falls back to the original
 * path — the scan still runs; it just is not crash-proof.
 */

function mealsDir(): Directory {
  const dir = new Directory(Paths.document, MEALS_DIR.name)
  dir.create({ intermediates: true, idempotent: true })
  return dir
}

export function persistCapture(photoUri: string): string {
  try {
    const dir = mealsDir()
    if (photoUri.startsWith(dir.uri)) return photoUri
    const name = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}.jpg`
    const dest = new File(dir, name)
    new File(photoUri).copySync(dest)
    return dest.uri
  } catch {
    return photoUri
  }
}

/** One at a time: a full-size photo is about 50 MB once decoded. */
let shrinking: Promise<void> = Promise.resolve()

/**
 * The photo kept with a meal is a copy 1600 px on its longest edge, not the camera's full-size
 * file: kept at full size, three scans a day grew by gigabytes a year, all of it in the device backup.
 * Called once the scan has read the original (the on-device text read wants every pixel). The file
 * keeps its name, so nothing that points at it changes. A photo already that small is left alone,
 * a failure keeps the full-size photo, and photos stored before this existed are not touched.
 */
export function shrinkStored(uris: readonly string[]): Promise<void> {
  shrinking = shrinking.then(async () => {
    for (const uri of uris) await shrinkOne(uri).catch(() => undefined)
  })
  return shrinking
}

/** Resolves once no stored photo is being replaced, so a scan never reads one in the middle of it. */
export const storedPhotosSettled = (): Promise<void> => shrinking

async function shrinkOne(uri: string): Promise<void> {
  if (!uri.startsWith(mealsDir().uri)) return
  const ctx = ImageManipulator.ImageManipulator.manipulate(uri)
  try {
    const full = await ctx.renderAsync()
    try {
      const size = storedPhotoResize(full.width, full.height)
      if (!size) return
      ctx.resize(size)
      const small = await ctx.renderAsync()
      try {
        const saved = new File((await small.saveAsync({ compress: 0.8, format: ImageManipulator.SaveFormat.JPEG })).uri)
        const stored = new File(uri)
        // Discarded while this ran: there is nothing to replace, and the copy must not bring it back.
        if (stored.exists) saved.moveSync(stored, { overwrite: true })
        else saved.delete()
      } finally {
        small.release()
      }
    } finally {
      full.release()
    }
  } finally {
    // Also what keeps ctx alive: Android cancels a render whose context was garbage-collected mid-await.
    ctx.release()
  }
}

export async function beginDraft(photoUri: string, engineId: EngineId): Promise<number | null> {
  try {
    const id = await ensureDraftCore(await db(), { photoUri, engineId, now: Date.now(), loggedAt: logNow(), slot: logSlot() })
    emitLogChanged('draft')
    return id
  } catch {
    return null
  }
}

export async function markDraft(photoUri: string, status: DraftStatus): Promise<void> {
  try {
    const h = await db()
    const id = await draftForPhotoCore(h, photoUri)
    if (id == null) return
    await setDraftStatusCore(h, id, status, Date.now())
    emitLogChanged('draft')
  } catch {
    /* the scan result matters more than its bookkeeping */
  }
}

/** The day a scan's draft will be logged to, or null when the photo has no draft. */
export async function draftDay(photoUri: string): Promise<string | null> {
  try {
    return await draftDayCore(await db(), photoUri)
  } catch {
    return null
  }
}

/** A scan's draft slot, whether it was chosen, and its day; null when the photo has no draft. */
export async function draftSlot(photoUri: string): Promise<DraftSlot | null> {
  try {
    return await draftSlotCore(await db(), photoUri)
  } catch {
    return null
  }
}

/** Move a scan's draft to now ("Log to Today"); resolves to the day it then sits on. */
export async function moveDraftToNow(photoUri: string): Promise<string | null> {
  try {
    const h = await db()
    await moveDraftCore(h, photoUri, Date.now())
    emitLogChanged('draft')
    return await draftDayCore(h, photoUri)
  } catch {
    return null
  }
}

/** Delete a stored photo by file name, only inside `meals/`. Missing files and odd names are ignored. */
function deleteMealFile(name: string): void {
  if (!name || name === '.' || name === '..') return
  try {
    const f = new File(mealsDir(), name)
    if (f.exists) f.delete()
  } catch {
    /* already gone */
  }
}

/** Remember the extra photos of a scan on its draft (names only). */
export async function setDraftExtras(photoUri: string, extraUris: readonly string[]): Promise<void> {
  try {
    const h = await db()
    const id = await draftForPhotoCore(h, photoUri)
    if (id != null) await setDraftExtrasCore(h, id, extraUris)
  } catch {
    /* the scan result matters more than its bookkeeping */
  }
}

/** URIs of the extra photos that still exist in meals/. Never throws. */
export async function draftExtras(photoUri: string): Promise<string[]> {
  try {
    const dir = mealsDir()
    return (await draftExtrasCore(await db(), photoUri))
      .filter((n) => n !== '.' && n !== '..')
      .map((n) => new File(dir, n))
      .filter((f) => f.exists)
      .map((f) => f.uri)
  } catch {
    return []
  }
}

/** "Discard Scan": the draft row and its stored photo both go. */
export async function discardCapture(photoUri: string): Promise<void> {
  if (!photoUri) return
  let extras: string[] = []
  try {
    const h = await db()
    const id = await draftForPhotoCore(h, photoUri)
    if (id != null) {
      extras = await draftExtrasCore(h, photoUri)
      await deleteDraftCore(h, id)
    }
    emitLogChanged('draft')
  } catch {
    /* fall through to the file */
  }
  try {
    const f = new File(photoUri)
    if (f.exists && photoUri.startsWith(mealsDir().uri)) f.delete()
  } catch {
    /* already gone */
  }
  extras.forEach(deleteMealFile)
}

/** At app start: expire drafts older than 48 h (and open drafts of removed modes) and delete their stored photos. */
export async function expireStaleDrafts(): Promise<void> {
  try {
    const h = await db()
    const names = [...(await expireStaleDraftsCore(h, Date.now())), ...(await discardRemovedModeDraftsCore(h))]
    names.forEach(deleteMealFile)
    if (names.length) emitLogChanged('draft')
  } catch {
    /* housekeeping must never block launch */
  }
}

let interruptedOnce = false

/** At app start, once per process: drafts still marked pending have no scan behind them (see interruptPendingDraftsCore). */
export async function interruptPendingDrafts(): Promise<void> {
  if (interruptedOnce) return
  interruptedOnce = true
  try {
    if ((await interruptPendingDraftsCore(await db())) > 0) emitLogChanged('draft')
  } catch {
    /* housekeeping must never block launch */
  }
}

/** The file a stored photo URI names inside the current `meals/` directory, or null when it is not there. */
export function resolvePhoto(stored: string | null): string | null {
  if (!stored) return null
  try {
    const f = new File(mealsDir(), photoName(stored))
    return f.exists ? f.uri : null
  } catch {
    return null
  }
}

/** At app start: delete photo files in `meals/` that no meal row uses (and are over an hour old). */
export async function sweepOrphanPhotos(): Promise<void> {
  try {
    const now = Date.now()
    const files = mealsDir()
      .list()
      .filter((e): e is File => e instanceof File)
      .map((f) => ({ uri: f.uri, modifiedAt: photoWrittenAt(f.uri, f.lastModified, now) }))
    for (const uri of await orphanPhotosCore(await db(), files, now)) {
      try {
        new File(uri).delete()
      } catch {
        /* already gone */
      }
    }
  } catch {
    /* housekeeping must never block launch */
  }
}
