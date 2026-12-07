import { router, useFocusEffect } from 'expo-router'
import { useCallback, useState } from 'react'
import type { ProviderId } from '@nutai/prompt'
import { PROVIDER_NAME } from '../../../src/components/CredentialForm'
import { setting } from '../../../src/data/repo'
import { named } from '../../../src/diagnostics/errors'
import { usePreferences } from '../../../src/hooks/usePreferences'
import { loadCredential, maskCredential } from '../../../src/inference/credentials'
import { CAN_SAVE, ensureSavePermission, turnOffAutoSaveIfRevoked } from '../../../src/photos/gallery'
import { useTheme } from '../../../src/theme/ThemeProvider'
import { Form, FormRow, FormSection, FormToggle } from '../../../src/ui/Form'
import { showUndo, UndoBar } from '../../../src/ui/UndoBar'

/** Photo Scan: the AI key behind photo scans and whether scan photos are copied to your library. */
export default function PhotoScanSettings() {
  const theme = useTheme()
  const { prefs, set } = usePreferences()
  const [providerLabel, setProviderLabel] = useState('–')

  // Read on every focus: the provider key changes on Set Up Photo Scan, with no signal back here.
  useFocusEffect(
    useCallback(() => {
      let alive = true
      void (async () => {
        const p = await setting('provider')
        if (!p || p === 'none') {
          if (alive) setProviderLabel('Not connected')
          return
        }
        const cred = await loadCredential(p as ProviderId)
        if (!alive) return
        setProviderLabel(
          cred ? `${PROVIDER_NAME[p as ProviderId]} · ${maskCredential(cred.value)}` : `${PROVIDER_NAME[p as ProviderId]} · key missing`,
        )
      })()
      return () => {
        alive = false
      }
    }, []),
  )

  // Photo access can be revoked in system Settings while the setting is on; coming back here corrects the toggle.
  const autoSavePhotos = prefs?.autoSavePhotos ?? false
  useFocusEffect(
    useCallback(() => {
      void turnOffAutoSaveIfRevoked(autoSavePhotos, () => set('autoSavePhotos', false))
    }, [autoSavePhotos, set]),
  )

  return (
    <>
      <Form>
        <FormSection footer="Photo scans use your own AI key.">
          <FormRow
            label="Set Up Photo Scan"
            icon="key"
            iconColor={theme.indigo}
            value={providerLabel}
            onPress={() => router.push('/provider-settings')}
          />
        </FormSection>

        {prefs && CAN_SAVE ? (
          <FormSection footer="Photos you take in the scanner are copied to your photo library. Photos you pick from your library are not copied again.">
            <FormToggle
              label="Save Scan Photos to Photos"
              value={prefs.autoSavePhotos}
              onValueChange={(on) => {
                if (!on) return void set('autoSavePhotos', false)
                void ensureSavePermission()
                  .then((granted) =>
                    granted ? set('autoSavePhotos', true) : showUndo(named('PHOTO-SAVE', 'FreeBulk is not allowed to add photos. Allow it in Settings.')),
                  )
                  .catch((e: unknown) => showUndo(named('PHOTO-SAVE', 'Could not change this setting.', e)))
              }}
            />
          </FormSection>
        ) : null}
      </Form>
      <UndoBar aboveTabBar />
    </>
  )
}
