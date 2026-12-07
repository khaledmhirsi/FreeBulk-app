import { router, useFocusEffect } from 'expo-router'
import { useCallback, useEffect, useRef, useState } from 'react'
import { AccessibilityInfo, ActivityIndicator, Alert, Keyboard, Pressable, StyleSheet, TextInput, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { PhotoScanNotice } from '../src/components/PhotoScanNotice'
import { putSetting, setting } from '../src/data/repo'
import { DESCRIBE_EXAMPLES } from '../src/scan/describe-examples'
import { opensSetup } from '../src/scan/label-core'
import { canDescribeWithAi, describeMeal, type DescribeOutcome } from '../src/scan/orchestrator'
import { useScan } from '../src/scan/store'
import { areaSoft } from '../src/theme/area'
import { useTheme } from '../src/theme/ThemeProvider'
import { MIN_TAP_TARGET } from '../src/theme/tokens'
import { BigButton } from '../src/ui/BigButton'
import { Button } from '../src/ui/Button'
import { CARD_RADIUS } from '../src/ui/Card'
import { LIST_INSET } from '../src/ui/List'
import { errorLine, errorText } from '../src/diagnostics/errors'
import { Notice } from '../src/ui/Notice'
import { ScrollScreen } from '../src/ui/ScrollScreen'
import { SheetActions } from '../src/ui/SheetActions'
import { Text } from '../src/ui/Text'
import { typeScale } from '../src/ui/typography'
import { closeModal } from '../src/ui/useCloseModal'
import { useKeyboardOverlap } from '../src/ui/useKeyboardOverlap'

/** The text of a description that was sent but not yet logged. Survives an app kill. */
const DRAFT_KEY = 'describe_draft'
const DOCK_HEIGHT = 76

type Failure = Extract<DescribeOutcome, { ok: false }> & { via: 'ai' | 'offline' }

/**
 * Describe Meal: type it, or dictate it with the keyboard's microphone.
 *
 * With an API key the user's own provider reads the text. Without one, or on
 * "Use Offline Match", a small parser reads the simple list shape and the food
 * database does the rest. Either way the meal lands on the same review screen
 * as a photo scan, and closing that screen comes back here with the text.
 */
export default function Describe() {
  const theme = useTheme()
  const insets = useSafeAreaInsets()
  const floor = useRef<View>(null)
  const overlap = useKeyboardOverlap(floor)
  const phase = useScan()
  const [text, setText] = useState('')
  const [ai, setAi] = useState<boolean | null>(null)
  const [busy, setBusy] = useState<'ai' | 'offline' | null>(null)
  const [failure, setFailure] = useState<Failure | null>(null)
  const sent = useRef(false)
  // Closed while the provider was reading: its Review must not be pushed over whatever is on screen now.
  const mounted = useRef(true)
  useEffect(
    () => () => {
      mounted.current = false
    },
    [],
  )
  const note = text.trim()

  // Re-checked on focus: coming back from Configure API Key changes the answer.
  useFocusEffect(
    useCallback(() => {
      let alive = true
      void canDescribeWithAi()
        .catch(() => false)
        .then((ok) => {
          if (alive) setAi(ok)
        })
      return () => {
        alive = false
      }
    }, []),
  )

  // A description that was sent and never logged (the app was closed) comes back.
  useEffect(() => {
    let alive = true
    void setting(DRAFT_KEY)
      .then((draft) => {
        if (alive && draft) setText((t) => t || draft)
      })
      .catch(() => {})
    return () => {
      alive = false
    }
  }, [])

  // Logging resets the scan. That is when the draft has done its job.
  useEffect(() => {
    if (sent.current && phase.kind === 'idle') void putSetting(DRAFT_KEY, '').catch(() => {})
  }, [phase.kind])

  function estimate(via: 'ai' | 'offline') {
    if (!note || busy) return
    // A photo, label or barcode scan left on the review screen, unlogged, or
    // one still running, would be replaced. A described meal is not asked
    // about: its text is right here.
    const running = phase.kind === 'analyzing'
    const open = running ? 'the scan in progress' : phase.kind === 'ready' && phase.mode !== 'text' ? (phase.result.items[0]?.row.displayName ?? 'your scan') : null
    if (!open) return void run(via)
    const why = running
      ? 'That scan has not finished. Estimating this description replaces it, and its photo stays in Food to scan again.'
      : 'That scan is reviewed but not logged. Estimating this description replaces it.'
    Alert.alert(`Replace ${running ? open : `“${open}”`}?`, why, [
      { text: 'Keep Scan', style: 'cancel' },
      { text: 'Replace Scan', style: 'destructive', onPress: () => void run(via) },
    ])
  }

  async function run(via: 'ai' | 'offline') {
    Keyboard.dismiss()
    setBusy(via)
    setFailure(null)
    sent.current = true
    void putSetting(DRAFT_KEY, note).catch(() => {})
    let outcome: DescribeOutcome
    try {
      outcome = await describeMeal(note, via)
    } catch (e) {
      outcome = {
        ok: false,
        code: 'DESCRIBE-CRASH',
        detail: errorText(e),
        message: 'Something went wrong on our side. Your text is still here. Try again.',
      }
    }
    setBusy(null)
    if (outcome.ok) {
      if (mounted.current) router.push('/result')
      return
    }
    setFailure({ ...outcome, via })
    AccessibilityInfo.announceForAccessibility(`Not estimated. ${outcome.message}`)
  }

  const keyIssue = opensSetup(failure?.failureKind)

  return (
    <>
      <SheetActions cancel={{ label: 'Close', onPress: () => closeModal() }} />
      <ScrollScreen
        contentContainerStyle={{ paddingHorizontal: LIST_INSET, paddingTop: 12, paddingBottom: DOCK_HEIGHT + overlap + insets.bottom + 16 }}
      >
        <View style={[styles.field, { backgroundColor: theme.bgElevated }]}>
          <TextInput
            autoFocus
            multiline
            value={text}
            onChangeText={(t) => {
              setText(t)
              setFailure(null)
            }}
            editable={!busy}
            placeholder="200 g chicken breast, a cup of rice and a tablespoon of olive oil"
            placeholderTextColor={theme.textFaint}
            accessibilityLabel="What you ate"
            accessibilityHint="Type it, or use the microphone on the keyboard to dictate"
            style={[typeScale.title3, styles.input, { color: theme.text }]}
          />
        </View>
        <Text variant="footnote" tone="secondary" style={styles.hint}>
          Type it, or tap the microphone on the keyboard and say it. Amounts you state are used exactly.
        </Text>

        {busy ? (
          <View style={styles.busy} accessible accessibilityLiveRegion="polite">
            <ActivityIndicator />
            <Text variant="subheadline" tone="secondary" style={{ flex: 1 }}>
              {busy === 'ai' ? 'Your AI provider is reading the description…' : 'Matching the food database…'}
            </Text>
          </View>
        ) : null}

        {failure ? (
          <View style={styles.block}>
            <Notice tone="neutral" title="Not Estimated">
              {`${failure.message}\n${errorLine(failure.code, failure.detail)}`}
            </Notice>
            {keyIssue ? <PhotoScanNotice reason="Describing a meal with AI needs a working key." /> : null}
            {failure.via === 'ai' ? (
              <Button title="Use Offline Match" variant={keyIssue ? 'plain' : 'secondary'} onPress={() => estimate('offline')} block />
            ) : null}
          </View>
        ) : null}

        <Text variant="subheadline" weight="600" tone="secondary" style={styles.sectionHeader} accessibilityRole="header">
          Examples
        </Text>
        <View style={styles.examples}>
          {DESCRIBE_EXAMPLES.map((example) => (
            <Pressable
              key={example}
              onPress={() => {
                setText(example)
                setFailure(null)
              }}
              disabled={!!busy}
              accessibilityRole="button"
              accessibilityLabel={`Use example: ${example}`}
              style={({ pressed }) => [styles.example, { backgroundColor: areaSoft(theme, 'food'), opacity: pressed ? 0.6 : 1 }]}
            >
              <Text variant="subheadline">{example}</Text>
            </Pressable>
          ))}
        </View>

        {ai === false ? (
          <View style={styles.block}>
            <Notice title="Offline Match">
              Describe works with no key: foods are matched offline from the bundled database. A plain list reads best:
              amount, unit, food. Anything it cannot match is left for you to choose.
            </Notice>
            {/* The AI key is an upgrade here, not a requirement. */}
            <Button title="Set Up Photo Scan" variant="secondary" onPress={() => router.push('/provider-settings')} block />
          </View>
        ) : ai ? (
          <View style={styles.block}>
            <Notice tone="uncertain">
              Read by your AI provider with your API key, then matched to the food database. Amounts you did not state
              are estimates and show their range.
            </Notice>
            {failure ? null : (
              <Button title="Use Offline Match" variant="plain" onPress={() => estimate('offline')} disabled={!note || !!busy} block />
            )}
          </View>
        ) : null}
      </ScrollScreen>

      <View ref={floor} collapsable={false} pointerEvents="none" style={styles.floor} />
      <View
        style={[styles.dock, { backgroundColor: theme.bg, bottom: overlap, paddingBottom: overlap > 0 ? 12 : Math.max(insets.bottom, 12) }]}
      >
        <BigButton
          title={busy ? 'Estimating…' : 'Estimate'}
          area="food"
          onPress={() => estimate(ai ? 'ai' : 'offline')}
          disabled={!note || !!busy || ai === null}
        />
      </View>
    </>
  )
}

const styles = StyleSheet.create({
  field: { borderRadius: CARD_RADIUS, padding: 14 },
  // Large enough to read back a dictated sentence; regular weight, it is body text.
  input: { minHeight: 132, textAlignVertical: 'top', fontWeight: '400' },
  hint: { marginTop: 8, marginHorizontal: 4 },
  busy: { flexDirection: 'row', alignItems: 'center', gap: 10, marginTop: 16, marginHorizontal: 4 },
  block: { marginTop: 16, gap: 10 },
  sectionHeader: { marginTop: 24, marginBottom: 8, marginHorizontal: 4 },
  examples: { gap: 8 },
  example: { minHeight: MIN_TAP_TARGET, justifyContent: 'center', borderRadius: 14, paddingHorizontal: 14, paddingVertical: 10 },
  floor: { position: 'absolute', left: 0, bottom: 0, width: 1, height: 1 },
  dock: { position: 'absolute', left: 0, right: 0, paddingHorizontal: LIST_INSET, paddingTop: 12 },
})
