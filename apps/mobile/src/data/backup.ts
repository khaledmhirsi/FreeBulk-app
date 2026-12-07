import Constants from 'expo-constants'
import * as DocumentPicker from 'expo-document-picker'
import { Directory, File, Paths } from 'expo-file-system'
import * as Sharing from 'expo-sharing'
import Storage from 'expo-sqlite/kv-store'
import { currentVersion } from '@nutai/db-adapter'
import { ONBOARDING_DONE_KEY } from '../onboarding/done-key'
import { db, putSetting } from './repo'
import { openNutritionDb } from '../db/expo-adapter'
import { repairFoodSnapshotsOnce } from './repair-core'
import { emitLogChanged } from './events'
import { resolvePhoto } from '../scan/capture'
import { BACKUPS_DIR } from './erase-core'
import {
  BACKUP_EXPORTED_KEY,
  buildBackupPayload,
  importBackupPayload,
  parseBackup,
  serializeBackup,
  type BackupPayload,
  type ImportOutcome,
  type ParseFailure,
} from './backup-core'

/**
 * The expo-facing half of backup/restore: file I/O and share/pick sheets.
 * All logic that can corrupt data lives in backup-core.ts, under tests.
 *
 * iPad note: sharing presents as an iPhone-style sheet because app.config.ts
 * sets supportsTablet: false. If that flag ever flips, shareAsync needs a
 * real-iPad retest (UIActivityViewController popover anchoring).
 */

function stamp(now: Date): string {
  const p = (n: number) => String(n).padStart(2, '0')
  return `${now.getFullYear()}-${p(now.getMonth() + 1)}-${p(now.getDate())}-${p(now.getHours())}${p(now.getMinutes())}${p(now.getSeconds())}`
}

export interface ExportResult {
  uri: string
  name: string
  shared: boolean
}

export async function exportAndShareBackup(): Promise<ExportResult> {
  const h = await db()
  const payload = await buildBackupPayload(h, {
    schemaVersion: await currentVersion(h),
    appVersion: Constants.expoConfig?.version ?? 'unknown',
    now: Date.now(),
  })
  const json = serializeBackup(payload)

  const dir = new Directory(Paths.cache, BACKUPS_DIR.name)
  dir.create({ intermediates: true, idempotent: true })
  const name = `freebulk-backup-${stamp(new Date())}.json`
  const file = new File(dir, name)
  file.create({ overwrite: true })
  file.write(json)

  let shared = false
  if (await Sharing.isAvailableAsync()) {
    await Sharing.shareAsync(file.uri, {
      mimeType: 'application/json',
      UTI: 'public.json',
      dialogTitle: 'Export FreeBulk data',
    })
    shared = true
    await putSetting(BACKUP_EXPORTED_KEY, String(Date.now()))
  }
  return { uri: file.uri, name, shared }
}

export type PickOutcome =
  | { ok: true; payload: BackupPayload }
  | { ok: false; reason: ParseFailure | 'cancelled' }

/** 50 MB: years of logging export to a few MB; anything this big is not ours and would stall JSON.parse. */
const MAX_BACKUP_BYTES = 50 * 1024 * 1024

/**
 * copyToCacheDirectory matters: it makes the OS copy whatever the user picked
 * (including Android content:// documents from Drive) into our own sandbox
 * and hand back a plain file:// URI — the entire SAF quirk class, sidestepped.
 */
export async function pickBackupFile(): Promise<PickOutcome> {
  let res: DocumentPicker.DocumentPickerResult
  try {
    res = await DocumentPicker.getDocumentAsync({
      type: 'application/json',
      copyToCacheDirectory: true,
      multiple: false,
    })
  } catch {
    // The picker failed to open or was torn down: no file was chosen, nothing to report on.
    return { ok: false, reason: 'cancelled' }
  }
  if (res.canceled || !res.assets?.[0]) return { ok: false, reason: 'cancelled' }

  // Never trust the picker's MIME filter — providers mislabel. Size, parse and check.
  let raw: string
  try {
    const file = new File(res.assets[0].uri)
    if ((file.size ?? 0) > MAX_BACKUP_BYTES) return { ok: false, reason: 'wrong-format' }
    raw = await file.text()
  } catch {
    return { ok: false, reason: 'bad-json' }
  }
  const parsed = parseBackup(raw)
  if (!parsed.ok) return { ok: false, reason: parsed.reason }
  return { ok: true, payload: parsed.payload }
}

export async function importBackup(payload: BackupPayload): Promise<ImportOutcome> {
  const h = await db()
  const outcome = await importBackupPayload(h, payload, await currentVersion(h), resolvePhoto)
  if (outcome.ok) {
    // An older backup can carry Food Search rows saved before the snapshot fix; the
    // cached db() will not rerun the repair, so run it on what was just imported.
    await repairFoodSnapshotsOnce(h, openNutritionDb).catch(() => {})
    // The restore is committed; a throwing listener must not turn it into a failure message.
    try {
      emitLogChanged('restore')
    } catch {
      /* listeners refresh on their next read */
    }
  }
  return outcome
}

/** After a successful restore: the app is set up. Skip onboarding forever. */
export async function finishRestore(): Promise<void> {
  await Storage.setItem(ONBOARDING_DONE_KEY, 'true')
}
