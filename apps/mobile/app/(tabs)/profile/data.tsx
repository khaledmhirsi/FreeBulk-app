import { router, useFocusEffect } from 'expo-router'
import { useCallback, useState } from 'react'
import { Alert, Platform } from 'react-native'
import { BACKUP_EXPORTED_KEY, restoreFlow } from '../../../src/data/backup-core'
import { exportAndShareBackup, finishRestore, importBackup, pickBackupFile } from '../../../src/data/backup'
import { resetEverything, setting } from '../../../src/data/repo'
import { named } from '../../../src/diagnostics/errors'
import { exportedText } from '../../../src/features/profile/rows-core'
import { resetAnswers } from '../../../src/onboarding/store'
import { reset as resetScan } from '../../../src/scan/store'
import { Form, FormButton, FormSection } from '../../../src/ui/Form'

const IOS = Platform.OS === 'ios'

/**
 * Your Data: back up, restore and the erase.
 *
 * NO Logout / Delete Account. There is no account and no server; a delete button that only clears
 * local data should say exactly that, which is what "Erase All Data" does.
 */
export default function DataSettings() {
  const [dataBusy, setDataBusy] = useState(false)
  const [exportedAt, setExportedAt] = useState<number | null>(null)

  const readExported = useCallback(() => {
    void setting(BACKUP_EXPORTED_KEY).then((v) => setExportedAt(v ? Number(v) : null))
  }, [])
  useFocusEffect(readExported)

  function exportData() {
    if (dataBusy) return
    setDataBusy(true)
    void (async () => {
      try {
        const res = await exportAndShareBackup()
        if (!res.shared) Alert.alert('Exported', `Saved to ${res.name}. Sharing is unavailable on this device.`)
      } catch (e) {
        Alert.alert('Export Failed', named('BACKUP-EXPORT', 'Could not write the backup file. Try again.', e))
      } finally {
        setDataBusy(false)
        readExported()
      }
    })()
  }

  function importData() {
    if (dataBusy) return
    void (async () => {
      const picked = await pickBackupFile()
      if (!picked.ok) {
        if (picked.reason !== 'cancelled') {
          Alert.alert('Not a Backup', "That doesn't look like a FreeBulk backup file.")
        }
        return
      }
      Alert.alert(
        'Restore This Backup?',
        'This replaces ALL data currently on this device and cannot be undone. Meal photos are not in backups. A photo stays only if its meal is in this backup and the photo is still on this phone.',
        [
          { text: 'Cancel', style: 'cancel' },
          {
            text: 'Restore',
            style: 'destructive',
            onPress: () => {
              setDataBusy(true)
              void (async () => {
                const res = await restoreFlow(() => importBackup(picked.payload), finishRestore)
                if (res.kind === 'newer') {
                  Alert.alert('Cannot Restore', 'This backup is from a newer version of FreeBulk. Update the app first, then try again.')
                } else if (res.kind === 'failed') {
                  // A restore that fails must SAY SO: the transaction rolled back and nothing was lost.
                  Alert.alert('Restore Failed', named('BACKUP-RESTORE', 'Nothing was changed.', res.error))
                } else {
                  // 'restored-unmarked' lands here too: setup was already marked done on this phone, so nothing is wrong.
                  router.replace('/')
                }
                setDataBusy(false)
              })()
            },
          },
        ],
      )
    })()
  }

  function startOver() {
    Alert.alert(
      'Erase Everything and Start Over?',
      'Deletes your profile, goals, weight history, logged meals, habits, lessons, settings and saved API keys from this device. It cannot be undone, and there is no backup on a server because there is no server.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Erase and Restart',
          style: 'destructive',
          onPress: () => {
            void resetEverything()
              .catch((e: unknown) => {
                Alert.alert('Not Everything Could Be Erased', named('ERASE-ALL', 'Some data may still be on this phone.', e))
              })
              .finally(() => {
                // The local data is gone either way. Reset answers too, or the next run starts
                // from the erased ones, including a provider whose key is gone.
                resetAnswers()
                // A scan on screen but not logged would outlive the erase in memory.
                resetScan()
                router.replace('/onboarding')
              })
          },
        },
      ],
    )
  }

  return (
    <Form>
      <FormSection
        title="Data"
        footer={`${exportedText(exportedAt, Date.now())}. Back Up writes one JSON file with everything but meal photos: meals, weights, goals, habits, settings. Your API key never travels in it, and ${IOS ? 'Apple Health and reminders are' : 'your Health connection and reminders are'} set per phone, so set those up again after restoring.`}
      >
        <FormButton label={dataBusy ? 'Working…' : 'Back Up Data'} icon="export" onPress={exportData} disabled={dataBusy} />
        <FormButton label="Restore from a Backup" icon="import" onPress={importData} disabled={dataBusy} />
      </FormSection>

      <FormSection footer="Deletes everything on this device, including saved API keys. There is no server copy.">
        <FormButton label="Erase All Data and Start Over" role="destructive" onPress={startOver} />
      </FormSection>
    </Form>
  )
}
