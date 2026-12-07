import { Stack, useFocusEffect } from 'expo-router'
import { useCallback, useState } from 'react'
import { Alert, Linking } from 'react-native'
import { connectHealth, disconnectHealth } from '../../../src/health/connect'
import { availability, healthCopy, manageAccess, type HealthAvailability } from '../../../src/health/store'
import { usePreferences } from '../../../src/hooks/usePreferences'
import { useTheme } from '../../../src/theme/ThemeProvider'
import { Form, FormButton, FormSection, FormToggle, FormValue } from '../../../src/ui/Form'

/** Health: the Apple Health or Health Connect connection. The title differs per platform, so the page sets it. */
export default function HealthSettings() {
  const theme = useTheme()
  const { prefs } = usePreferences()
  const [healthAvail, setHealthAvail] = useState<HealthAvailability | 'checking'>('checking')
  const [healthBusy, setHealthBusy] = useState(false)

  // Health access changes outside the app, with no signal: read on every focus.
  useFocusEffect(
    useCallback(() => {
      let alive = true
      void availability().then((avail) => {
        if (alive) setHealthAvail(avail)
      })
      return () => {
        alive = false
      }
    }, []),
  )

  function onHealthToggle(on: boolean) {
    if (healthBusy) return
    if (!on) {
      void disconnectHealth()
      return
    }
    setHealthBusy(true)
    void (async () => {
      const res = await connectHealth()
      setHealthBusy(false)
      // iOS never reports whether READ access was granted; Android does. The copy
      // says only what the platform actually told us, and where access lives.
      if (!healthCopy) return
      const { title, message } = healthCopy.connectResult(res)
      Alert.alert(title, res.error ? `${message}\n\n${res.error}` : message)
    })()
  }

  return (
    <>
      {healthCopy ? <Stack.Screen options={{ title: healthCopy.name }} /> : null}
      <Form>
        {healthCopy ? (
          <FormSection footer={healthCopy.sectionFooter}>
            {healthAvail === 'available' ? (
              <FormToggle
                label={healthBusy ? 'Connecting…' : healthCopy.toggleLabel}
                icon="health"
                iconColor={theme.activity}
                value={!!prefs?.healthSync}
                disabled={healthBusy}
                onValueChange={onHealthToggle}
              />
            ) : healthAvail === 'needs-update' && healthCopy.needsUpdateValue ? (
              <FormButton
                label={healthCopy.needsUpdateValue}
                onPress={() => void Linking.openURL('market://details?id=com.google.android.apps.healthdata').catch(() => undefined)}
              />
            ) : (
              <FormValue label={healthCopy.name} value={healthAvail === 'checking' ? '…' : healthCopy.unavailableValue} />
            )}
            {healthAvail === 'available' && manageAccess ? (
              <FormButton label="Manage Access in Health Connect" onPress={() => void manageAccess?.()} />
            ) : null}
          </FormSection>
        ) : null}
      </Form>
    </>
  )
}
