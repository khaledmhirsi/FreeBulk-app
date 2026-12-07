import { router } from 'expo-router'
import { useState } from 'react'
import { ActivityIndicator, Alert, ScrollView, StyleSheet, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import type { BackupPayload } from '../../src/data/backup-core'
import { describeBackup, restoreFlow } from '../../src/data/backup-core'
import { finishRestore, importBackup, pickBackupFile } from '../../src/data/backup'
import { useTheme } from '../../src/theme/ThemeProvider'
import { Button } from '../../src/ui/Button'
import { ListRow, ListSection } from '../../src/ui/List'
import { Notice } from '../../src/ui/Notice'
import { Text } from '../../src/ui/Text'
import { named } from '../../src/diagnostics/errors'

/**
 * Restore from a backup — the escape hatch from re-doing onboarding on a new
 * phone. Deliberately NOT built on the onboarding step chrome: this is not a
 * step in the flow, and a near-empty progress bar here would be a lie.
 *
 * The one thing a restore cannot bring back is the API key: keys live in the
 * Keychain and never travel inside export files, on purpose. The screen says
 * so before the user commits.
 */
export default function RestoreScreen() {
  const theme = useTheme()
  const insets = useSafeAreaInsets()
  const [payload, setPayload] = useState<BackupPayload | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function pick() {
    setError(null)
    const res = await pickBackupFile()
    if (!res.ok) {
      if (res.reason === 'cancelled') return
      setError(
        res.reason === 'bad-json'
          ? 'That file could not be read as JSON.'
          : "That doesn't look like a FreeBulk backup file.",
      )
      return
    }
    setPayload(res.payload)
  }

  function confirmRestore() {
    if (!payload || busy) return
    Alert.alert(
      'Restore this backup?',
      'This replaces any data currently on this device and cannot be undone.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Restore',
          style: 'destructive',
          onPress: () => {
            void (async () => {
              setBusy(true)
              const res = await restoreFlow(() => importBackup(payload), finishRestore)
              if (res.kind === 'newer') {
                setError('This backup was made with a newer version of FreeBulk. Update the app first, then try again.')
              } else if (res.kind === 'failed') {
                // Rolled back; nothing was changed. Say so, never fail silently.
                setError(named('ONBOARD-RESTORE', 'Restore failed and nothing was changed.', res.error))
              } else if (res.kind === 'restored-unmarked') {
                // The data is restored; only the "setup is done" flag was not written.
                setError(named('ONBOARD-RESTORE', 'Your data was restored, but setup could not be marked as done. Tap Restore again with the same file to finish. Restoring twice is safe.', res.error))
              } else {
                router.replace('/')
              }
              setBusy(false)
            })()
          },
        },
      ],
    )
  }

  return (
    <View style={{ flex: 1, backgroundColor: theme.bg }}>
      <ScrollView
        contentInsetAdjustmentBehavior="never"
        alwaysBounceVertical={false}
        contentContainerStyle={styles.scroll}
      >
        <Text variant="largeTitle" accessibilityRole="header">
          Restore from a Backup
        </Text>
        <Text variant="body" tone="secondary" style={{ marginTop: 8 }}>
          Pick a FreeBulk export file. Your meals, weights, goals and most settings come back. Reminders, Health, saving scan photos and your Photo Scan provider stay as they are on this phone. Meal photos are not in backups. A photo stays only if its meal is in this backup and the photo is still on this phone.
        </Text>

        {payload ? (
          <ListSection inset={false} title="Backup Found">
            <ListRow
              title={describeBackup(payload)}
              subtitle={`Exported ${new Date(payload.exported_at).toLocaleDateString()}`}
              icon="checkCircle"
              iconColor={theme.affirm}
            />
          </ListSection>
        ) : (
          <ListSection inset={false}>
            <ListRow
              title="Choose Backup File"
              subtitle="freebulk-backup-….json"
              icon="import"
              iconColor={theme.goal}
              onPress={() => void pick()}
            />
          </ListSection>
        )}

        {error ? (
          <View style={{ marginTop: 20 }}>
            <Notice>{error}</Notice>
          </View>
        ) : null}

        <View style={{ marginTop: 20 }}>
          <Notice tone="uncertain" icon="key">
            One thing never travels in a backup: your API key. Keys stay in the device Keychain, so after restoring
            you will re-enter it once in Profile.
          </Notice>
        </View>
      </ScrollView>

      <View style={[styles.dock, { paddingBottom: Math.max(insets.bottom, 16) + 8 }]}>
        {busy ? <ActivityIndicator style={{ marginBottom: 12 }} /> : null}
        <Button
          title={busy ? 'Restoring…' : 'Restore'}
          onPress={confirmRestore}
          disabled={!payload || busy}
          block
          size="large"
        />
        {payload ? (
          <Button title="Choose a Different File" variant="plain" onPress={() => setPayload(null)} block />
        ) : null}
      </View>
    </View>
  )
}

const styles = StyleSheet.create({
  scroll: { flexGrow: 1, paddingHorizontal: 20, paddingTop: 8, paddingBottom: 24 },
  dock: { paddingHorizontal: 20, paddingTop: 12, gap: 6 },
})
