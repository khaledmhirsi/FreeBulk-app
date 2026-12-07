import { router, Stack, useFocusEffect } from 'expo-router'
import { useCallback, useState } from 'react'
import { Alert, StyleSheet, View } from 'react-native'
import { PROVIDER_MODELS, cheapestModel, modelOrCheapest, providersByPrice, type ProviderId } from '@nutai/prompt'
import { CredentialForm, PROVIDER_NAME } from '../src/components/CredentialForm'
import { putSetting, setting } from '../src/data/repo'
import { clearCredential, loadCredential, maskCredential } from '../src/inference/credentials'
import { activeAfterRemove } from '../src/inference/credential-core'
import { useTheme } from '../src/theme/ThemeProvider'
import { LIST_INSET, ListRow, ListSection } from '../src/ui/List'
import { ScrollScreen } from '../src/ui/ScrollScreen'
import { Button } from '../src/ui/Button'
import { Notice } from '../src/ui/Notice'
import { SheetActions } from '../src/ui/SheetActions'
import { Text } from '../src/ui/Text'

/**
 * Provider settings — everything the onboarding key screen can do, available
 * forever. Change provider, change model, re-verify a key, clear it. Nothing
 * decided during onboarding is a life sentence.
 */
export default function ProviderSettings() {
  const theme = useTheme()
  const [provider, setProvider] = useState<ProviderId>('anthropic')
  const [modelId, setModelId] = useState<string>('')
  const [masked, setMasked] = useState<string | null>(null)
  const [showForm, setShowForm] = useState(false)
  // Set by a successful save in this visit, so the next step is one tap away.
  const [justSaved, setJustSaved] = useState(false)

  const refresh = useCallback(() => {
    void (async () => {
      const p = (await setting('provider')) as ProviderId | 'none' | ''
      const active = p && p !== 'none' ? p : 'anthropic'
      setProvider(active)
      setModelId(modelOrCheapest(active, await setting('provider_model')))
      // 'none' means the last key was removed: show the empty state, not another provider's stale key.
      // Unset ('' on an install from before the setting) still loads the key that may be saved.
      const cred = p !== 'none' ? await loadCredential(active) : null
      setMasked(cred ? maskCredential(cred.value) : null)
      setShowForm(!cred)
    })()
  }, [])
  useFocusEffect(refresh)

  function selectProvider(p: ProviderId) {
    setProvider(p)
    setJustSaved(false)
    setShowForm(true)
    void (async () => {
      const cred = await loadCredential(p)
      setMasked(cred ? maskCredential(cred.value) : null)
      setShowForm(!cred)
      if (cred) {
        await putSetting('provider', p)
        const m = PROVIDER_MODELS[p][0]!.id
        setModelId(m)
        await putSetting('provider_model', m)
      }
    })()
  }

  function removeKey() {
    Alert.alert(
      'Remove This Key?',
      `Photo scans stop working until you add a ${PROVIDER_NAME[provider]} key again. Your logged data is not touched.`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Remove',
          style: 'destructive',
          onPress: () => {
            void (async () => {
              await clearCredential(provider)
              const others = (Object.keys(PROVIDER_MODELS) as ProviderId[]).filter((id) => id !== provider)
              const withKey: ProviderId[] = []
              for (const id of others) if (await loadCredential(id)) withKey.push(id)
              const next = activeAfterRemove(withKey, provider)
              await putSetting('provider', next)
              if (next !== 'none') await putSetting('provider_model', cheapestModel(next).id)
              refresh()
            })()
          },
        },
      ],
    )
  }

  return (
    <>
      <Stack.Screen options={{ title: 'Set Up Photo Scan' }} />
      <SheetActions confirm={{ label: 'Done', onPress: () => router.back() }} />
      <ScrollScreen>
        <View style={styles.intro}>
          <Text variant="body">
            {`Photo scan and AI describe read your meal from a photo or a sentence, using your own AI provider key. A scan costs about $${cheapestModel(provider).approxScanCostUsd.toFixed(4)} with ${PROVIDER_NAME[provider]}, billed by them.`}
          </Text>
          <Text variant="subheadline" tone="secondary" style={{ marginTop: 6 }}>
            Photos and text you ask the AI to read go to the AI provider you choose. Google’s ML Kit, which reads text in photos on the phone, sends Google usage and diagnostic data. Nothing else leaves this phone unless you share or save it yourself.
          </Text>
        </View>

        <ListSection
          title="Provider"
          footer="Sorted by price, with no recommendation. Photos and text you ask the AI to read go to the provider you choose and nowhere else. There is no FreeBulk server."
        >
          {providersByPrice().map((p) => (
            <ListRow
              key={p}
              title={PROVIDER_NAME[p]}
              subtitle={`From ~$${cheapestModel(p).approxScanCostUsd.toFixed(4)} per scan`}
              accessory={provider === p ? 'check' : 'none'}
              accessibilityRole="radio"
              selected={provider === p}
              onPress={() => selectProvider(p)}
            />
          ))}
        </ListSection>

        {justSaved && masked ? (
          <View style={styles.success}>
            <Notice tone="info" icon="checkCircle" title="Photo Scan Is Ready">
              {`Your ${PROVIDER_NAME[provider]} key works and is saved on this phone.`}
            </Notice>
            <Button title="Try a Scan" block onPress={() => router.dismissTo('/camera')} />
          </View>
        ) : null}

        {masked ? (
          <ListSection title="API Key">
            <ListRow title="Key Saved" value={masked} icon="key" iconColor={theme.indigo} />
            <ListRow
              title="Replace Key"
              action
              onPress={() => {
                setJustSaved(false)
                setShowForm(true)
              }}
            />
            <ListRow title="Remove Key" destructive onPress={removeKey} />
          </ListSection>
        ) : null}

        {showForm ? (
          <View style={styles.form}>
            <Text variant="headline" weight="600" tone="secondary" accessibilityRole="header" style={styles.formHeader}>
              {masked ? 'Replace Key' : `Add Your ${PROVIDER_NAME[provider]} Key`}
            </Text>
            <CredentialForm
              provider={provider}
              onSaved={(m) => {
                setModelId(m)
                setJustSaved(true)
                refresh()
              }}
            />
          </View>
        ) : null}

        {masked ? (
          <ListSection
            title="Model"
            footer="The cheapest vision model is the honest default: frontier models are not measurably better at portion size, which is where nearly all the error lives."
          >
            {PROVIDER_MODELS[provider].map((m) => (
              <ListRow
                key={m.id}
                title={m.label}
                subtitle={`~$${m.approxScanCostUsd.toFixed(4)} per scan`}
                accessory={m.id === modelId ? 'check' : 'none'}
                accessibilityRole="radio"
                selected={m.id === modelId}
                onPress={() => {
                  setModelId(m.id)
                  void putSetting('provider_model', m.id)
                }}
              />
            ))}
          </ListSection>
        ) : null}
      </ScrollScreen>
    </>
  )
}

const styles = StyleSheet.create({
  intro: { paddingHorizontal: LIST_INSET * 2, paddingTop: 8, paddingBottom: 4 },
  success: { marginTop: 16, paddingHorizontal: LIST_INSET, gap: 12 },
  form: { marginTop: 24, paddingHorizontal: LIST_INSET },
  formHeader: { marginHorizontal: LIST_INSET, marginBottom: 10 },
})
