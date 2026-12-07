import * as Clipboard from 'expo-clipboard'
import { useState } from 'react'
import { ActivityIndicator, Linking, Platform, Pressable, StyleSheet, TextInput, View } from 'react-native'
import { PROVIDER_MODELS, cheapestModel, type ProviderId } from '@nutai/prompt'
import { putSetting } from '../data/repo'
import { looksPlausible, saveCredential, type CredentialKind } from '../inference/credentials'
import { normalizeKey, saveVerified, validateWithModelFallback } from '../inference/credential-core'
import { validateCredential } from '../inference/pathA/validate'
import { useTheme } from '../theme/ThemeProvider'
import { Button } from '../ui/Button'
import { CARD_RADIUS } from '../ui/Card'
import { Icon } from '../ui/Icon'
import { errorLine } from '../diagnostics/errors'
import { Notice } from '../ui/Notice'
import { Segmented } from '../ui/Segmented'
import { Text } from '../ui/Text'
import { typeScale } from '../ui/typography'

/**
 * The credential entry + validation form, shared VERBATIM between onboarding
 * and settings. The validation UX here — two Anthropic credential shapes, six
 * named failure states, wrong-tab recovery, raw HTTP detail on failure — is
 * exactly the kind of logic that silently drifts when copy-pasted, and a
 * drifted copy is how "works in onboarding, broken in settings" happens.
 *
 * On success it persists everything scans need (Keychain credential + the
 * provider/provider_model settings the orchestrator reads) and reports up.
 */

const CONSOLE_URL: Record<ProviderId, string> = {
  anthropic: 'https://console.anthropic.com/settings/keys',
  openai: 'https://platform.openai.com/api-keys',
  google: 'https://aistudio.google.com/apikey',
  openrouter: 'https://openrouter.ai/settings/keys',
}

export const PROVIDER_NAME: Record<ProviderId, string> = {
  anthropic: 'Anthropic',
  openai: 'OpenAI',
  google: 'Google',
  openrouter: 'OpenRouter',
}

const MONO = Platform.select({ ios: 'Menlo', default: 'monospace' })

export function CredentialForm({
  provider,
  onSaved,
}: {
  provider: ProviderId
  onSaved: (modelId: string) => void
}) {
  const theme = useTheme()
  const [kind, setKind] = useState<CredentialKind>('api_key')
  const [value, setValue] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [errorTitle, setErrorTitle] = useState("That key didn't work")
  // The raw status and body. Shown on failure so a bad key is diagnosable
  // instead of mysterious — a generic message is what made this unfixable.
  const [detail, setDetail] = useState<string | null>(null)
  const [ok, setOk] = useState(false)
  const [shape, setShape] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)

  // The model the key was verified with: the cheapest, or the next one when the account cannot use it.
  const [verifiedModelId, setVerifiedModelId] = useState<string | null>(null)
  const model = PROVIDER_MODELS[provider].find((m) => m.id === verifiedModelId) ?? cheapestModel(provider)
  const key = normalizeKey(value)
  const plausible = looksPlausible(provider, kind, key)

  async function verify() {
    if (busy || !plausible) return
    setBusy(true)
    setError(null)

    const res = await validateWithModelFallback(PROVIDER_MODELS[provider], (id) => validateCredential(provider, id, { kind, value: key }))
    setBusy(false)

    if (!res.ok) {
      setError(explain(res.error.kind, res.error.message))
      setErrorTitle(
        res.error.kind === 'offline' || res.error.kind === 'timeout-ambiguous'
          ? `Could not reach ${PROVIDER_NAME[provider]}`
          : res.error.kind === 'key-invalid'
            ? 'That key was rejected'
            : res.error.kind === 'bad-request'
              ? 'That key has a stray character'
              : "That key didn't work",
      )
      setDetail(errorLine(res.error.code, res.detail))
      return
    }

    // Store the shape the provider ACTUALLY accepted, not the tab that was
    // selected — pasting a CLI token into the API-key tab is the most common
    // mistake here, and correcting it silently beats failing on it.
    const acceptedKind = res.usedShape === 'bearer' ? 'oauth' : 'api_key'
    const saved = await saveVerified(async () => {
      await saveCredential(provider, { kind: acceptedKind, value: key })
      await putSetting('provider', provider)
      await putSetting('provider_model', res.modelId)
    })
    if (!saved.ok) {
      setErrorTitle("That key wasn't saved")
      setError(saved.error)
      setDetail(null)
      return
    }
    setVerifiedModelId(res.modelId)
    setShape(res.usedShape)
    setOk(true)
    onSaved(res.modelId)
  }

  return (
    <View style={{ gap: 14 }}>
      {/* Anthropic accepts either shape, so the choice is explicit. */}
      {provider === 'anthropic' ? (
        <Segmented
          options={[
            { value: 'api_key', label: 'API Key' },
            { value: 'oauth', label: 'Claude CLI Token' },
          ]}
          value={kind}
          onChange={(k) => {
            setKind(k)
            setError(null)
          }}
          accessibilityLabel="Credential type"
        />
      ) : null}

      {/* The key field comes first: it is the one thing this form needs. */}
      <View style={{ gap: 6 }}>
        <Text variant="subheadline" weight="600">
          {kind === 'oauth' ? 'Your Claude CLI token' : `Your ${PROVIDER_NAME[provider]} API key`}
        </Text>
        <View style={styles.inputRow}>
          <TextInput
            accessibilityLabel={kind === 'oauth' ? 'Claude CLI token' : 'API key'}
            placeholder={kind === 'oauth' ? 'Paste the token' : 'Paste your API key'}
            placeholderTextColor={theme.textFaint}
            value={value}
            onChangeText={(t) => {
              setValue(t)
              setError(null)
              setDetail(null)
              setOk(false)
            }}
            autoCapitalize="none"
            autoCorrect={false}
            // Always masked: the full key is never shown back, before or after saving.
            secureTextEntry
            editable={!busy}
            textContentType="password"
            style={[
              typeScale.body,
              styles.input,
              { flex: 1 },
              {
                color: theme.text,
                backgroundColor: theme.bgElevated,
                borderColor: error ? theme.textFaint : 'transparent',
              },
            ]}
          />
          <Button
            title="Paste"
            variant="secondary"
            size="small"
            disabled={busy}
            accessibilityLabel="Paste from clipboard"
            onPress={() => {
              void Clipboard.getStringAsync().then((t) => {
                if (!t) return
                setValue(t.trim())
                setError(null)
                setDetail(null)
                setOk(false)
              })
            }}
          />
        </View>
      </View>

      <View style={[styles.card, { backgroundColor: theme.bgElevated }]}>
        {provider === 'anthropic' && kind === 'oauth' ? (
          <>
            <Text variant="headline">Sign in through the Claude CLI</Text>
            <Text variant="subheadline" tone="secondary" style={{ marginTop: 4 }}>
              On a computer with Claude Code installed, run this and paste what it prints:
            </Text>
            <Pressable
              onPress={() => {
                void Clipboard.setStringAsync('claude setup-token')
                setCopied(true)
              }}
              accessibilityRole="button"
              accessibilityLabel="Copy the command claude setup-token"
              style={[styles.code, { backgroundColor: theme.bgSunken }]}
            >
              <Text style={{ fontFamily: MONO, fontSize: 15 }}>claude setup-token</Text>
              <Icon name={copied ? 'check' : 'copy'} size={16} color={copied ? theme.affirm : theme.textMuted} />
            </Pressable>
            <Text variant="footnote" tone="secondary" style={{ marginTop: 10 }}>
              This uses your existing Claude subscription instead of API credit. The check below proves it can actually
              run scans, not just log in.
            </Text>
            <Text variant="footnote" tone="secondary" style={{ marginTop: 6 }}>
              Using a subscription token outside Anthropic's own apps may be against Anthropic's terms. An API key is the
              supported way.
            </Text>
          </>
        ) : (
          <>
            <Text variant="headline">Get a key from {PROVIDER_NAME[provider]}</Text>
            <Pressable
              onPress={() => void Linking.openURL(CONSOLE_URL[provider])}
              accessibilityRole="link"
              style={styles.link}
              hitSlop={8}
            >
              <Text variant="body" tone="tint">
                Open the {PROVIDER_NAME[provider]} console
              </Text>
              <Icon name="link" size={15} color={theme.tint} scaleWithText />
            </Pressable>
            <Text variant="footnote" tone="secondary" style={{ marginTop: 8 }}>
              Billing is between you and {PROVIDER_NAME[provider]}. We never see the key, and there is no account here
              to attach it to.
            </Text>
            {provider === 'google' ? (
              <Text variant="footnote" tone="secondary" style={{ marginTop: 6 }}>
                On a free Gemini key, Google's terms let it use what you send, including meal photos, to improve its
                products, and people may review it. Turn on billing for the key if you do not want that.
              </Text>
            ) : null}
          </>
        )}
      </View>

      {busy ? (
        <View style={styles.busy}>
          <ActivityIndicator />
          <Text variant="subheadline" tone="secondary">
            Checking with {PROVIDER_NAME[provider]}…
          </Text>
        </View>
      ) : null}

      {error ? (
        <Notice tone="neutral" title={errorTitle}>
          <Text variant="subheadline" tone="secondary">
            {error}
          </Text>
          {detail ? (
            <Text selectable style={{ fontFamily: MONO, fontSize: 11, marginTop: 6, color: theme.textMuted }}>
              {detail}
            </Text>
          ) : null}
        </Notice>
      ) : null}

      {ok ? (
        <Notice tone="info" icon="checkCircle" title="Key works">
          {`Verified as ${shape === 'bearer' ? 'an OAuth / CLI token' : 'an API key'}. Using ${model.label} at roughly $${model.approxScanCostUsd.toFixed(4)} per scan.`}
        </Notice>
      ) : (
        <Button title={busy ? 'Checking…' : 'Verify and Save'} onPress={() => void verify()} disabled={busy || !plausible} block />
      )}
    </View>
  )
}

/** Six named states. "Something went wrong" tells nobody what to do next. */
function explain(kind: string, fallback: string): string {
  switch (kind) {
    case 'key-invalid':
      return 'That credential was rejected. Check you copied the whole thing, with no quotes or spaces, and that the tab above matches its type. An API key and a CLI token use different headers.'
    case 'quota-exhausted':
      return 'The credential works, but the account is out of credit. Add billing with your provider and try again.'
    case 'model-unavailable':
      return 'The key works, but none of the models this app uses are enabled for this account. Some models need billing history before they unlock. Check billing with the provider, then try again.'
    case 'offline':
      return 'No connection to the provider. Nothing was saved. Try again when you are back online.'
    case 'timeout-ambiguous':
      return 'The check timed out. Nothing was saved.'
    default:
      return fallback
  }
}

const styles = StyleSheet.create({
  card: { padding: 16, borderRadius: CARD_RADIUS, borderCurve: 'continuous' },
  code: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: 12,
    paddingHorizontal: 14,
    paddingVertical: 12,
    borderRadius: 12,
    minHeight: 44,
  },
  link: { flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 8, minHeight: 32 },
  input: {
    paddingHorizontal: 16,
    paddingVertical: 14,
    borderRadius: Platform.OS === 'ios' ? 14 : 16,
    borderCurve: 'continuous',
    borderWidth: 1.5,
    minHeight: 52,
  },
  inputRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  busy: { flexDirection: 'row', alignItems: 'center', gap: 10, justifyContent: 'center' },
})
