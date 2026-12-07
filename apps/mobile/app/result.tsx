import { Image } from 'expo-image'
import { router, Stack, useFocusEffect } from 'expo-router'
import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from 'react'
import { isAnswerable } from '@nutai/repair'
import { AccessibilityInfo, ActivityIndicator, Pressable, StyleSheet, TextInput, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import type { Band } from '@nutai/confidence'
import type { IngredientRow, WebLookupResult } from '@nutai/core-schema'
import type { Goal } from '@nutai/goals'
import type { ResolvedItem } from '@nutai/pipeline'
import { addedKcal, healthScore, mealTitle, rowTotals } from '@nutai/totals'
import { ConfidenceChip, ConfidenceReasons } from '../src/components/ConfidenceChip'
import { PhotoScanNotice } from '../src/components/PhotoScanNotice'
import { logDay as viewedLogDay, logNow, setReviewOnTop, subscribeLogDay } from '../src/data/log-day'
import { logDayLabel, logDayLong } from '../src/data/log-day-core'
import { isMealSlot } from '../src/data/date-utils'
import { logSlot, setLogSlot, subscribeLogSlot } from '../src/data/log-slot'
import { currentGoal, loadPreferences, logMeal } from '../src/data/repo'
import { useLogDayLabel } from '../src/hooks/useLogDayLabel'
import { selectToday } from '../src/hooks/useSelectedDay'
import { useLocalDate } from '../src/hooks/useToday'
import { usePreferences } from '../src/hooks/usePreferences'
import { CAN_SAVE, savePhoto } from '../src/photos/gallery'
import { photoActions } from '../src/photos/photo-rules'
import { shareMealParams } from '../src/photos/share-card-core'
import { amountHint, gPerMlOf, gramsFromShown, packGramsFor, parseAmount, shownAmount } from '../src/scan/amount-core'
import { reviewSlot, type DraftSlot } from '../src/scan/capture-core'
import { discardCapture, draftDay, draftSlot, markDraft, moveDraftToNow, resolvePhoto } from '../src/scan/capture'
import { confirmDiscardScan } from '../src/scan/confirm-discard'
import { needsRetake, opensSetup } from '../src/scan/label-core'
import { needsAmount, needsPick } from '../src/scan/describe-core'
import { MacroChips, MealHeader } from '../src/features/core'
import { SLOTS, slotTitle } from '../src/features/core/meal-slots-core'
import { lookupCardView, offersWebOptions } from '../src/scan/lookup-core'
import { domainOf, editorLeads, portionChipChosen, portionLine, reviewMenuActions, rowShowsRange, rowSource, rowStartsExpanded, type ReviewAction } from '../src/scan/review-core'
import { canAddLabelPhoto, canFixScan, cancelLabelRead, chooseCandidate, lookupOther, retryLookup, retryScan } from '../src/scan/orchestrator'
import { offersLabelPhoto, type PrintedFacts } from '../src/scan/panel-core'
import {
  answerQuestion,
  applyWebOption,
  editGrams,
  removeRow,
  reset,
  setSaving,
  useScan,
  type WebLookupState,
} from '../src/scan/store'
import { useTheme } from '../src/theme/ThemeProvider'
import { MIN_TAP_TARGET } from '../src/theme/tokens'
import { ActionMenu } from '../src/ui/ActionMenu'
import { BigButton } from '../src/ui/BigButton'
import { Button } from '../src/ui/Button'
import { CARD_RADIUS, Metric } from '../src/ui/Card'
import { ChoiceMenu } from '../src/ui/ChoiceMenu'
import { Icon, type SymbolName } from '../src/ui/Icon'
import { LIST_INSET } from '../src/ui/List'
import { errorLine, named } from '../src/diagnostics/errors'
import { Notice } from '../src/ui/Notice'
import { useTemplateSaved } from '../src/ui/resultFlags'
import { ScrollScreen } from '../src/ui/ScrollScreen'
import { SheetActions } from '../src/ui/SheetActions'
import { Text } from '../src/ui/Text'
import { UndoBar } from '../src/ui/UndoBar'
import { typeScale } from '../src/ui/typography'
import { useLargeText } from '../src/ui/useLargeText'

/** Quick portions, as multiples of the row's 1× weight. */
const PORTIONS = [0.5, 1, 1.5, 2] as const

/**
 * The result screen.
 *
 * SPEC-accuracy-engine.md §8.2, and ruling 2 of PLAN.md §3.3.
 *
 * ONE primary action: `Log it`. There is no `Fix Results` mode.
 *
 * That is not a simplification, it is the fix. A separate "fix mode" structurally
 * forces the interruption cost to be paid even when nothing is worth asking, and
 * it is what makes "re-analysis that deletes the ingredients you already
 * corrected" possible at all. THE REVIEW SCREEN IS THE FIX SCREEN. Every row is
 * editable in place, and every edit recomputes locally, instantly, for free.
 *
 * Honesty rules on this screen: every estimate keeps its range (violet chip),
 * its assumptions (the disclosed defaults) and its source line. Nothing is
 * hidden to look cleaner.
 */
export default function Result() {
  const theme = useTheme()
  const insets = useSafeAreaInsets()
  const phase = useScan()
  const [expandedBand, setExpandedBand] = useState(false)
  const [logging, setLogging] = useState(false)
  const [logError, setLogError] = useState<string | null>(null)
  const [dockHeight, setDockHeight] = useState(0)
  const [answers, setAnswers] = useState<Record<string, string>>({})
  const [changing, setChanging] = useState<Record<string, boolean>>({})
  const [score, setScore] = useState<{ visible: boolean; goal?: Goal }>({ visible: false })
  const [moreNutrition, setMoreNutrition] = useState(false)
  const largeText = useLargeText()
  // Share and Save to Photos need the resolved file: the stored absolute URI can go stale.
  const { prefs } = usePreferences()
  const viewedDay = useLogDayLabel()
  const today = useLocalDate()
  const photoUri = phase.kind === 'ready' ? phase.photoUri : null
  // A photo or label scan lands on its draft's day, fixed when the scan started; other writers on the viewed day.
  const [draft, setDraft] = useState<{ uri: string; day: string | null } | null>(null)
  useEffect(() => {
    if (!photoUri) return
    let alive = true
    void draftDay(photoUri).then((day) => {
      if (alive) setDraft({ uri: photoUri, day })
    })
    return () => {
      alive = false
    }
  }, [photoUri])
  const scanDay = draft && draft.uri === photoUri ? draft.day : null
  const logDay = scanDay ? logDayLabel(scanDay, today) : viewedDay
  const viewedDate = useSyncExternalStore(subscribeLogDay, viewedLogDay)
  // Said at the top of the screen, with the way out: a past day is easy to pick and easy to miss.
  const pastDay = logDayLong(scanDay ?? viewedDate, today)
  const [movingDay, setMovingDay] = useState(false)
  // Log It writes logSlot() when one is chosen, else the draft's slot, else the clock's.
  const [scanSlot, setScanSlot] = useState<DraftSlot | null>(null)
  // Read again whenever the draft moves ("Log to Today" re-stamps it).
  useEffect(() => {
    if (!photoUri) return
    let alive = true
    void draftSlot(photoUri).then((s) => {
      if (alive) setScanSlot(s)
    })
    return () => {
      alive = false
    }
  }, [photoUri, draft])
  const chosenSlot = useSyncExternalStore(subscribeLogSlot, logSlot)
  const mealSlot = reviewSlot(chosenSlot, scanSlot, logNow())
  function logToToday() {
    selectToday()
    if (!photoUri || !scanDay) return
    // A photo scan's day was fixed at the shutter: its draft moves too, and Log It waits for that write.
    setMovingDay(true)
    void moveDraftToNow(photoUri).then((day) => {
      setDraft({ uri: photoUri, day })
      setMovingDay(false)
    })
  }
  // While Review is on top a long absence keeps the day this meal is going to (see resetsLogDay).
  useFocusEffect(
    useCallback(() => {
      setReviewOnTop(true)
      return () => setReviewOnTop(false)
    }, []),
  )
  const photoFile = useMemo(() => resolvePhoto(photoUri), [photoUri])

  useEffect(() => {
    let alive = true
    void Promise.all([loadPreferences(), currentGoal()])
      .then(([prefs, goal]) => {
        if (alive) setScore({ visible: prefs.healthScoreVisible, ...(goal ? { goal: goal.goalType } : {}) })
      })
      // The score is optional. The review must open without it.
      .catch(() => {})
    return () => {
      alive = false
    }
  }, [])

  // The scan finishes behind a spinner; a screen-reader user has to be told.
  const outcome =
    phase.kind === 'ready'
      ? `Scan ready. ${phase.result.items[0]?.row.displayName ?? 'Your meal'}.`
      : phase.kind === 'failed'
        ? `Scan failed. ${phase.message}`
        : null
  useEffect(() => {
    if (outcome) AccessibilityInfo.announceForAccessibility(outcome)
  }, [outcome])

  // A described row can still be missing its food (no confident offline match)
  // or its amount ("a handful of almonds": no weight anyone stated). Either way
  // it carries no real numbers, so the meal cannot be logged or saved, and the
  // reason is shown above the buttons and read out: never a silent dead end.
  const rows = phase.kind === 'ready' ? phase.result.meal.ingredients : []
  const blockedReason = [
    phase.kind === 'ready' && rows.length === 0 ? 'Add at least one item to log this meal.' : '',
    rows.some(needsPick)
      ? 'Some items are not matched to a food yet. Choose a food for each, or search for it and remove the unmatched item.'
      : '',
    rows.some(needsAmount) ? 'Some items have no amount yet. Enter the grams for each.' : '',
  ]
    .filter(Boolean)
    .join(' ')
  const blocked = blockedReason !== ''
  useEffect(() => {
    if (blockedReason) AccessibilityInfo.announceForAccessibility(`Can’t log or save yet. ${blockedReason}`)
  }, [blockedReason])

  // The same key save-meal marks: the photo, or for a described meal its own id (its first row is always item-0).
  const savedKey = phase.kind === 'ready' ? phase.photoUri || phase.result.meal.id : null
  const templateSaved = useTemplateSaved(savedKey)

  if (phase.kind === 'analyzing' || phase.kind === 'captured') {
    const stage = phase.kind === 'analyzing' ? phase.stage : 'preparing'
    const copy =
      stage === 'preparing'
        ? 'Preparing the photo…'
        : stage === 'identifying'
          ? 'Identifying ingredients…'
          : 'Matching the nutrition database…'
    return (
      <>
        <Stack.Screen options={{ title: '' }} />
        <SheetActions cancel={{ label: 'Close', onPress: () => router.back() }} />
        <View style={[styles.center, { backgroundColor: theme.bg }]}>
          <Thumbnail uri={phase.photoUri} />
          <ActivityIndicator style={{ marginTop: 28 }} />
          <Text variant="title3" align="center" style={{ marginTop: 14 }} accessibilityLiveRegion="polite">
            {copy}
          </Text>
          {phase.photoUri ? (
            <Text variant="subheadline" tone="secondary" align="center" style={{ marginTop: 6 }}>
              Your photo is saved. Nothing is lost if this fails.
            </Text>
          ) : null}
          {/* Only once the draft exists: before that there is nothing stored to discard. */}
          {phase.kind === 'analyzing' && phase.photoUri ? (
            <View style={{ marginTop: 28 }}>
              <Button title="Discard Scan" variant="plain" onPress={() => confirmDiscardScan(phase.photoUri, () => router.back())} />
            </View>
          ) : null}
        </View>
        <UndoBar />
      </>
    )
  }

  if (phase.kind === 'failed') {
    const isKeyIssue = opensSetup(phase.failureKind)
    const retake = needsRetake(phase.code)
    const canRetry = isKeyIssue ? !!phase.photoUri : phase.canRetry
    const discard = () => confirmDiscardScan(phase.photoUri, () => router.back())
    return (
      <>
        <Stack.Screen options={{ title: '' }} />
        <SheetActions cancel={{ label: 'Close', onPress: () => router.back() }} />
        <View style={[styles.center, { backgroundColor: theme.bg, paddingBottom: insets.bottom + 16 }]}>
          <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}>
            <Thumbnail uri={phase.photoUri} dimmed />
            <Text variant="title2" align="center" style={{ marginTop: 24 }}>
              Couldn’t Read This Meal
            </Text>
            <Text variant="body" tone="secondary" align="center" style={{ marginTop: 8 }}>
              {phase.message}
            </Text>
            {/* The failure's name and cause: a screenshot of this line is enough to find the line of code. */}
            <Text variant="footnote" tone="secondary" align="center" selectable style={{ marginTop: 12 }}>
              {errorLine(phase.code, phase.detail)}
            </Text>
          </View>
          <View style={styles.failedActions}>
            {isKeyIssue ? <PhotoScanNotice reason="Reading this photo needs a working key." /> : null}
            {retake ? (
              <Button
                title="Retake Photo"
                onPress={() => {
                  void (async () => {
                    await discardCapture(phase.photoUri)
                    reset()
                    router.replace('/camera')
                  })()
                }}
                block
              />
            ) : null}
            {canRetry ? (
              <Button title="Try Again" variant={isKeyIssue ? 'secondary' : 'primary'} onPress={() => void retryScan()} block />
            ) : null}
            <Button
              title="Log Manually Instead"
              variant="secondary"
              onPress={() => {
                void (async () => {
                  // The photo and its draft stay (as Not Finished, to try again or discard): only Discard Scan deletes, and it asks.
                  if (phase.photoUri) await markDraft(phase.photoUri, 'failed')
                  reset()
                  router.replace('/food-search')
                })()
              }}
              block
            />
            {/* Set apart from the two ways forward, and it asks first: the photo is not recoverable. */}
            <View style={{ marginTop: 20 }}>
              <Button title="Discard Scan" variant="plain" onPress={discard} block />
            </View>
          </View>
        </View>
        <UndoBar />
      </>
    )
  }

  if (phase.kind !== 'ready') {
    return (
      <>
        <SheetActions cancel={{ label: 'Close', onPress: () => router.back() }} />
        <View style={[styles.center, { backgroundColor: theme.bg }]}>
          <Icon name="food" size={44} color={theme.textFaint} />
          <Text variant="title3" style={{ marginTop: 12 }}>
            Nothing to Show Yet
          </Text>
        </View>
        <UndoBar />
      </>
    )
  }

  const { result } = phase
  const highlighted = result.questions.filter((q) => q.state === 'highlighted')
  // The whole scan's energy, before the "how much of it" answer.
  const scannedKcal = addedKcal({ ...result.meal, portionEatenFraction: 1 })
  // One place to say how much was eaten: while that question is on screen, a lone item hides its ×chips.
  const portionAsked = highlighted.some((q) => q.question.id === 'portion_eaten')
  const preAnswered = result.questions.filter((q) => q.state === 'pre_answered')
  // One chip row for both the highlighted card and an assumption being changed.
  const optionChips = (q: (typeof result.questions)[number]) => {
    // Keyed by meal too: question ids repeat after a Fix, and an old answer must not light up the new result.
    const key = `${result.meal.id}:${q.rowId}:${q.question.id}`
    return (
      <View style={styles.chipRow}>
        {q.question.options.map((opt) => {
          // "How much of it" is one answer for the meal: the lit chip is the fraction in force (also after a Fix).
          const chosen =
            q.question.id === 'portion_eaten'
              ? portionChipChosen(opt.value, result.meal.portionEatenFraction, answers[key] != null)
              : answers[key] === opt.value
          // "How much of it": each answer says what it logs, always a share of everything that was scanned.
          const eaten = q.question.id === 'portion_eaten' ? Math.round(scannedKcal * Number(opt.value)) : null
          return (
            <Pressable
              key={opt.value}
              onPress={() => {
                setAnswers((a) => ({ ...a, [key]: opt.value }))
                answerQuestion(q, opt.value)
              }}
              accessibilityRole="button"
              accessibilityLabel={`${q.text} ${opt.label}${eaten != null ? `, ${eaten} kilocalories` : ''}`}
              accessibilityState={{ selected: chosen }}
              style={({ pressed }) => [
                styles.chip,
                { backgroundColor: theme.bgElevated, borderColor: chosen ? theme.uncertain : theme.bgElevated, opacity: pressed ? 0.7 : 1 },
              ]}
            >
              <Text variant="subheadline" weight="600">
                {opt.label}
              </Text>
              {eaten != null ? (
                <Text variant="footnote" tone="secondary">
                  {`${eaten.toLocaleString()} kcal`}
                </Text>
              ) : null}
            </Pressable>
          )
        })}
      </View>
    )
  }
  const title = mealTitle(result.meal.ingredients.map((r) => ({ name: r.displayName, kcal: rowTotals(r).kcal })))
  // The day total sums the rows' own energy; the hero shows that same number, not the Atwater display figure.
  const kcal = addedKcal(result.meal)
  const fixable = canFixScan(phase)
  // A described meal has no photo to re-ask about: its fix is the text itself.
  const described = phase.mode === 'text'
  const grams = result.meal.ingredients.reduce((a, r) => a + r.grams, 0)
  // One item: its amount box and chips go on the first screen, under a shorter photo.
  const lead = editorLeads(rows.length)
  const printed = phase.printed
  // One label read at a time, and no logging until it lands: the read would change the meal after it was logged.
  const reading = Object.values(printed ?? {}).some((f) => f.label === 'reading')
  const canAddLabel = canAddLabelPhoto(phase) && !reading
  const bands = phase.bands
  const webLookups = phase.webLookups
  const card = (row: IngredientRow) => (
    <IngredientCard
      key={row.id}
      row={row}
      band={bands[row.id]}
      candidates={result.items.find((i) => i.row.id === row.id)?.candidates ?? []}
      lookup={webLookups[row.id]}
      stacked={largeText}
      rowCount={rows.length}
      hideMultiples={portionAsked && rows.length === 1}
      facts={printed?.[row.id]}
      canAddLabel={canAddLabel}
    />
  )

  function logIt() {
    if (logging || blocked || reading || movingDay || phase.kind !== 'ready') return
    setLogging(true)
    setLogError(null)
    // From this tap on, a lookup that finishes late changes nothing: what is on screen now is what is saved.
    setSaving(result.meal.id)
    void (async () => {
      try {
        await logMeal(result, phase.meta, phase.photoUri, logNow())
        reset()
        router.dismissAll()
      } catch (e) {
        const message = 'This meal could not be saved, so nothing was added to your day. Your edits are still here.'
        setSaving(null)
        setLogging(false)
        setLogError(named('MEAL-LOG', message, e))
        AccessibilityInfo.announceForAccessibility(message)
      }
    })()
  }

  // Preferences still loading: no photo actions yet, so Save to Photos does not flash in and out.
  const photo =
    prefs && photoFile
      ? photoActions({ photoUri, fileExists: true, isMealPhoto: phase.mode === 'meal', autoSave: prefs.autoSavePhotos, canSave: CAN_SAVE })
      : { share: false, save: false }
  const run: Record<ReviewAction, { icon: SymbolName; onPress: () => void }> = {
    'save-meal': { icon: 'bookmark', onPress: () => router.push({ pathname: '/save-meal', params: { name: title } }) },
    fix: { icon: 'pencil', onPress: () => router.push('/fix-result') },
    'edit-text': { icon: 'pencil', onPress: () => router.back() },
    share: {
      icon: 'export',
      onPress: () => {
        if (photoFile) router.push({ pathname: '/share-meal', params: shareMealParams({ photoUri: photoFile, ...result.totals, kcal }) })
      },
    },
    'save-photo': { icon: 'photo', onPress: () => void (photoFile && savePhoto(photoFile)) },
  }
  const menu = reviewMenuActions({ fixable: fixable && !reading, described, blocked, templateSaved, share: photo.share, savePhoto: photo.save }).map((a) => ({
    label: a.label,
    ...run[a.id],
  }))

  return (
    <>
      <Stack.Screen options={{ title: 'Review' }} />
      <SheetActions cancel={{ label: 'Close', onPress: () => router.back() }} />
      <ScrollScreen
        contentContainerStyle={{
          paddingHorizontal: LIST_INSET,
          // Room for the floating dock so the last row scrolls clear. Its measured height already includes the inset padding.
          paddingBottom: dockHeight > 0 ? dockHeight + 16 : insets.bottom + (largeText ? 300 : 120) + (logError || blocked ? 100 : 0),
        }}
      >
        {pastDay ? (
          <View style={styles.pastDay}>
            <Notice tone="uncertain" icon="calendar" title={`Logging to ${pastDay}`} />
            <View style={{ alignItems: 'flex-start' }}>
              <Button title="Log to Today" variant="secondary" size="small" onPress={logToToday} disabled={movingDay} />
            </View>
          </View>
        ) : null}
        <View style={{ alignItems: 'flex-start' }}>
          <ChoiceMenu
            label={`Meal: ${slotTitle(mealSlot)}`}
            options={SLOTS.map((k) => ({ key: k, label: slotTitle(k), selected: k === mealSlot }))}
            onSelect={(k) => isMealSlot(k) && setLogSlot(k)}
          />
        </View>
        {/* Protein leads. The band qualifies the calories: it never replaces them. */}
        <View style={[styles.card, { backgroundColor: theme.bgElevated }]}>
          <MealHeader photoUri={phase.photoUri || null} title={title} proteinG={result.totals.protein_g} kcal={kcal} compact={lead} />
          <View style={styles.chipLine}>
            <ConfidenceChip value={kcal} band={result.mealBand} onPress={() => router.push('/accuracy')} />
            {/* No chip when the band is too tight to qualify, so no why either. */}
            {result.mealBand.tier !== 'none' ? (
              <Pressable
                onPress={() => setExpandedBand((v) => !v)}
                accessibilityRole="button"
                accessibilityLabel="Why this confidence"
                accessibilityState={{ expanded: expandedBand }}
                hitSlop={10}
                style={({ pressed }) => ({ minHeight: 28, justifyContent: 'center', opacity: pressed ? 0.4 : 1 })}
              >
                <Text variant="footnote" tone="tint">
                  Why?
                </Text>
              </Pressable>
            ) : null}
          </View>
          {expandedBand ? (
            <>
              <ConfidenceReasons band={result.mealBand} />
              {result.mealBand.tier !== 'none' ? (
                <Text variant="footnote" tone="secondary" style={{ marginTop: 8 }}>
                  {kcal} kcal is what gets added to your day. The range is how sure the estimate is.
                </Text>
              ) : null}
            </>
          ) : null}
          <View style={{ marginTop: 14 }}>
            <MacroChips carbsG={result.totals.carbs_g} fatG={result.totals.fat_g} />
          </View>
        </View>

        {lead && rows[0] ? <View style={{ marginTop: 12 }}>{card(rows[0])}</View> : null}

        {/* Highlighted questions: at most one, ever. */}
        {highlighted.map((q) => {
          const key = `${result.meal.id}:${q.rowId}:${q.question.id}`
          return (
          <View key={key} style={[styles.card, { backgroundColor: theme.uncertainBg }]}>
            <View style={styles.qHead}>
              <Icon name="help" size={18} color={theme.uncertain} weight="semibold" scaleWithText />
              <Text variant="headline" style={{ flex: 1 }}>
                {q.text}
              </Text>
            </View>
            {optionChips(q)}
          </View>
          )
        })}

        {/* Every silent default is shown. None is ever hidden. */}
        {preAnswered.length > 0 ? (
          <View style={[styles.card, { backgroundColor: theme.bgElevated, gap: 10 }]}>
            <Text variant="subheadline" weight="600" tone="secondary">
              Assumptions
            </Text>
            {preAnswered.map((q) => {
              const key = `${result.meal.id}:${q.rowId}:${q.question.id}`
              if (!isAnswerable(q.question.id)) {
                return (
                  <View key={key} style={styles.assumption}>
                    <Icon name="sparkles" size={14} color={theme.uncertain} scaleWithText />
                    <Text variant="subheadline" style={{ flex: 1 }}>
                      {q.disclosure}
                    </Text>
                  </View>
                )
              }
              const line = q.question.id === 'portion_eaten' ? portionLine(result.meal.portionEatenFraction) : q.disclosure
              return (
                <View key={key} style={{ gap: 8 }}>
                  <View style={styles.assumption}>
                    <Icon name="sparkles" size={14} color={theme.uncertain} scaleWithText />
                    <Text variant="subheadline" style={{ flex: 1 }}>
                      {line}
                    </Text>
                    <Pressable
                      onPress={() => setChanging((c) => ({ ...c, [key]: !c[key] }))}
                      accessibilityRole="button"
                      accessibilityLabel={`Change: ${line}`}
                      accessibilityState={{ expanded: changing[key] === true }}
                      style={({ pressed }) => ({ minHeight: MIN_TAP_TARGET, justifyContent: 'center', opacity: pressed ? 0.6 : 1 })}
                      hitSlop={8}
                    >
                      <Text variant="subheadline" color={theme.uncertain} weight="600">
                        Change
                      </Text>
                    </Pressable>
                  </View>
                  {changing[key] ? optionChips(q) : null}
                </View>
              )
            })}
          </View>
        ) : null}

        {lead ? null : (
          <>
            <Text variant="headline" weight="600" tone="secondary" style={styles.sectionHeader} accessibilityRole="header">
              Ingredients
            </Text>
            <Text variant="footnote" tone="secondary" style={styles.sectionHint}>
              Tap an item to change its amount. Tapping ×1 confirms it and tightens that item’s range.
            </Text>
            <View style={{ gap: 10 }}>{rows.map(card)}</View>
          </>
        )}

        {/* Fiber, sugar, sodium and the meal score: there when wanted, folded away by default. */}
        <Pressable
          onPress={() => setMoreNutrition((v) => !v)}
          accessibilityRole="button"
          accessibilityLabel="More Nutrition"
          accessibilityHint="Fiber, sugar, sodium and the meal score"
          accessibilityState={{ expanded: moreNutrition }}
          style={({ pressed }) => [styles.disclosure, { opacity: pressed ? 0.6 : 1 }]}
        >
          <Text variant="headline" weight="600" tone="secondary" style={{ flex: 1 }}>
            More Nutrition
          </Text>
          <Icon name="chevron" size={12} color={theme.textFaint} style={{ transform: [{ rotate: moreNutrition ? '90deg' : '0deg' }] }} />
        </Pressable>
        {moreNutrition ? (
          <NutrientsCard
            totals={result.totals}
            grams={grams}
            stacked={largeText}
            {...(score.visible ? { scoreFor: score.goal ?? 'maintain' } : {})}
          />
        ) : null}

        {/* A missed item is added from the bundled database: offline, no model call. */}
        <View style={styles.addItem}>
          <Button
            title="Add Item"
            icon="plus"
            variant="secondary"
            onPress={() => router.push({ pathname: '/food-search', params: { pick: 'result' } })}
          />
        </View>
      </ScrollScreen>

      <View
        style={[
          styles.dock,
          { paddingBottom: Math.max(insets.bottom, 12), backgroundColor: theme.bg, borderTopColor: theme.border },
        ]}
        onLayout={(e) => setDockHeight(e.nativeEvent.layout.height)}
      >
        {phase.fixFailure ? (
          <Notice tone="neutral" title="Not Updated">
            {`${phase.fixFailure.message} Your meal and your edits are kept. To try again, ${phase.fixFailure.via === 'label' && canAddLabel ? 'tap Add Label Photo.' : 'open the menu and tap Fix.'} (${errorLine(phase.fixFailure.code, phase.fixFailure.detail)})`}
          </Notice>
        ) : null}
        {logError ? (
          <Notice tone="neutral" title="Not Logged">
            {logError}
          </Notice>
        ) : null}
        {blocked ? (
          <Notice tone="uncertain" title="Can’t Log or Save Yet">
            {blockedReason}
          </Notice>
        ) : null}
        {logDay ? (
          <Text variant="footnote" tone="secondary">
            {`Logging to ${logDay}`}
          </Text>
        ) : null}
        {/* One primary action. Everything else sits under More. At accessibility text sizes the two stack, Log It first. */}
        <View style={largeText ? styles.dockStacked : styles.dockRow}>
          <View style={largeText ? null : { flex: 1 }}>
            <BigButton
              title={logging ? 'Logging…' : reading ? 'Reading the Label…' : logError ? 'Try Again' : 'Log It'}
              onPress={logIt}
              area="food"
              disabled={logging || blocked || reading || movingDay}
            />
          </View>
          {menu.length > 0 ? (
            <View style={styles.more}>
              <ActionMenu accessibilityLabel="More" icon="ellipsis" actions={menu} minHitSize={MIN_TAP_TARGET} />
            </View>
          ) : null}
        </View>
      </View>
      <UndoBar bottomOffset={dockHeight} />
    </>
  )
}

/**
 * One ingredient: what it is, where its numbers came from, how much of it,
 * and how sure the app is. Compact until tapped; the editor below the name
 * edits locally and for free.
 */
function IngredientCard({
  row,
  band,
  candidates,
  lookup,
  stacked,
  rowCount,
  hideMultiples,
  facts,
  canAddLabel,
}: {
  row: IngredientRow
  band: Band | undefined
  candidates: NonNullable<ResolvedItem['candidates']>
  lookup: WebLookupState | undefined
  stacked: boolean
  rowCount: number
  /** The meal-level "how much of it" question is on screen and this is the only item: no ×chips beside it. */
  hideMultiples: boolean
  facts?: PrintedFacts | undefined
  canAddLabel: boolean
}) {
  const theme = useTheme()
  const noAmount = needsAmount(row)
  const [open, setOpen] = useState(() => rowStartsExpanded(row, rowCount))
  // Only a row the user opens takes the keyboard. One that starts open must not cover the screen on arrival.
  const [userOpened, setUserOpened] = useState(false)
  // A row that comes to need its amount or its food stays open until it has them.
  const expanded = open || noAmount || needsPick(row)
  // What the user is typing. Null means "show the row's weight", so a chip or
  // a published serving size that changes the weight shows up in the field.
  const [typed, setTyped] = useState<string | null>(null)
  // Chips scale the 1× weight: the weight as last set by anything but a chip.
  const [portion, setPortion] = useState({ base: row.grams, mult: 1 })
  const current = Math.abs(portion.base * portion.mult - row.grams) < 0.5 ? portion : { base: row.grams, mult: 1 }
  const confirmed = row.gramPathway === 'user_edited'
  // A drink row is stored in grams but shown and edited in ml.
  const gPerMl = gPerMlOf(row.assumptions)
  const shown = shownAmount(row.grams, gPerMl)
  const unit = shown.unit
  const unitWord = unit === 'ml' ? 'millilitres' : 'grams'
  const typedHint = typed == null ? null : amountHint(typed, shown.value, unit)
  const amountText = noAmount ? 'No amount' : `${Math.round(shown.value)} ${unit}`
  const packGrams = facts?.pack ? packGramsFor(facts.pack, gPerMl) : null

  return (
    <View style={[styles.ingredient, { backgroundColor: theme.bgElevated }]}>
      <Pressable
        onPress={() => {
          if (!open) setUserOpened(true)
          setOpen((v) => !v)
        }}
        accessibilityRole="button"
        accessibilityLabel={`${row.displayName}, ${noAmount ? 'no amount yet' : `${Math.round(shown.value)} ${unitWord}`}, ${rowSource(row).text}`}
        accessibilityHint={expanded === open ? (open ? 'Hides the editor' : 'Shows the amount and food editor') : 'Stays open until it has an amount and a food'}
        accessibilityState={{ expanded }}
        style={({ pressed }) => [stacked ? styles.ingredientStacked : styles.ingredientTop, styles.rowToggle, { opacity: pressed ? 0.6 : 1 }]}
      >
        <View style={stacked ? { gap: 2 } : { flex: 1, gap: 2 }}>
          <Text variant="body" weight="600" numberOfLines={2}>
            {row.displayName}
          </Text>
          <SourceLine row={row} />
        </View>
        <View style={styles.ingredientControls}>
          <Text variant="subheadline" weight="600" rounded color={noAmount ? theme.uncertain : theme.text}>
            {amountText}
          </Text>
          <Icon name="chevron" size={12} color={theme.textFaint} style={{ transform: [{ rotate: expanded ? '90deg' : '0deg' }] }} />
        </View>
      </Pressable>

      {expanded ? (
        <>
          <View style={[styles.ingredientControls, { marginTop: 10 }]}>
            <View style={[styles.gramField, { backgroundColor: theme.bgSunken, borderColor: noAmount ? theme.uncertain : theme.bgSunken }]}>
              <TextInput
                accessibilityLabel={`${unit === 'ml' ? 'Millilitres' : 'Grams'} of ${row.displayName}`}
                {...(noAmount ? { accessibilityHint: `No amount yet. Enter the ${unitWord} to count this item.` } : {})}
                autoFocus={userOpened}
                keyboardType="numeric"
                value={typed ?? String(Math.round(shown.value))}
                onChangeText={(t) => {
                  setTyped(t)
                  // An empty field is mid-edit, not "zero grams". Anything else that cannot be used shows the hint below.
                  const n = parseAmount(t)
                  if (n != null) editGrams(row.id, gramsFromShown(n, gPerMl))
                }}
                // Leaving the field shows the amount that really counts.
                onBlur={() => setTyped(null)}
                selectTextOnFocus
                style={[typeScale.body, styles.gramInput, { color: theme.text }]}
              />
              <Text variant="subheadline" tone="secondary">
                {unit}
              </Text>
            </View>
            <View style={{ flex: 1 }} />
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`Remove ${row.displayName}`}
              onPress={() => removeRow(row.id)}
              style={({ pressed }) => [styles.remove, { backgroundColor: pressed ? theme.bgSunken : undefined }]}
            >
              <Icon name="trash" size={18} color={theme.textMuted} />
            </Pressable>
          </View>

          {typedHint ? (
            <Text variant="footnote" weight="600" color={theme.uncertain} style={{ marginTop: 8 }}>
              {typedHint}
            </Text>
          ) : null}

          {noAmount ? (
            <Text variant="footnote" weight="600" color={theme.uncertain} style={{ marginTop: 8 }}>
              Enter an amount. The database has no weight for this measure of this food, so nothing is counted yet.
            </Text>
          ) : null}

          {/* ×1 says "that weight is right": it changes no number and narrows the range. */}
          <View style={[styles.portionRow, (noAmount || (hideMultiples && packGrams == null)) && { display: 'none' }]}>
            {(hideMultiples ? [] : PORTIONS).map((k) => {
              const selected = confirmed && current.mult === k
              const amount = Math.round(shownAmount(current.base, gPerMl).value * k)
              return (
                <Pressable
                  key={k}
                  accessibilityRole="button"
                  accessibilityLabel={`${k} times the portion of ${row.displayName}, ${amount} ${unitWord}`}
                  accessibilityState={{ selected }}
                  onPress={() => {
                    setTyped(null)
                    setPortion({ base: current.base, mult: k })
                    editGrams(row.id, current.base * k)
                  }}
                  style={({ pressed }) => [
                    styles.portionChip,
                    { backgroundColor: selected ? theme.tintContainer : theme.bgSunken, opacity: pressed ? 0.6 : 1 },
                  ]}
                >
                  <Text variant="subheadline" weight="600" color={selected ? theme.onTintContainer : theme.text}>
                    ×{k}
                  </Text>
                </Pressable>
              )
            })}
            {packGrams != null ? (() => {
              const selected = confirmed && Math.abs(row.grams - packGrams) < 0.5
              return (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`Whole pack of ${row.displayName}, ${Math.round(shownAmount(packGrams, gPerMl).value)} ${unitWord}`}
                  accessibilityState={{ selected }}
                  onPress={() => {
                    setTyped(null)
                    editGrams(row.id, packGrams)
                  }}
                  style={({ pressed }) => [
                    styles.portionChip,
                    { backgroundColor: selected ? theme.tintContainer : theme.bgSunken, opacity: pressed ? 0.6 : 1 },
                  ]}
                >
                  <Text variant="subheadline" weight="600" color={selected ? theme.onTintContainer : theme.text}>
                    Whole Pack
                  </Text>
                </Pressable>
              )
            })() : null}
          </View>

          {/* With one row the meal chip already says it. */}
          {rowCount > 1 && band && rowShowsRange(row) ? (
            <View style={{ marginTop: 8 }}>
              <ConfidenceChip value={(row.nutrientSnapshot.kcal * row.grams) / 100} band={band} />
            </View>
          ) : null}

          {/* One way to choose the food per card: while the web options are on offer below, they are it. */}
          {candidates.length > 0 && !offersWebOptions(lookup) && (row.origin !== 'web_lookup' || needsPick(row)) ? (
            <View style={{ marginTop: 8, alignItems: 'flex-start' }}>
              <ChoiceMenu
                label={needsPick(row) ? 'Choose the food' : 'Not right? Choose the food'}
                title="Did you mean…"
                tint={theme.uncertain}
                options={candidates.map((c) => ({
                  key: c.foodId,
                  label: c.brand ? `${c.name} (${c.brand})` : c.name,
                  ...(c.kcalPer100g != null ? { detail: `${Math.round(c.kcalPer100g)} kcal/100 g` } : {}),
                  selected: row.sourceFoodId === c.foodId,
                }))}
                onSelect={(foodId) => void chooseCandidate(row.id, foodId)}
              />
            </View>
          ) : null}

          {/* None of the candidates, or no candidates at all: find it in the database, then remove this row. */}
          {needsPick(row) ? (
            <View style={{ marginTop: 8, alignItems: 'flex-start' }}>
              <Button
                title="Search Foods"
                icon="search"
                variant="secondary"
                size="small"
                onPress={() => router.push({ pathname: '/food-search', params: { pick: 'result' } })}
              />
            </View>
          ) : null}
        </>
      ) : null}

      {/* Outside the fold: a running lookup or its question must be seen without opening the row. */}
      {lookup ? <WebLookupCard rowId={row.id} state={lookup} /> : null}
      {facts?.label === 'reading' ? (
        <View style={styles.lookupQuiet}>
          <ActivityIndicator size="small" />
          <Text variant="footnote" tone="secondary" style={{ flex: 1 }}>
            Reading the label…
          </Text>
          {/* The read can take over a minute and holds Log It: Cancel gives the meal back at once. */}
          <Button title="Cancel" variant="plain" size="small" onPress={() => cancelLabelRead(row.id)} accessibilityLabel={`Cancel reading the label of ${row.displayName}`} />
        </View>
      ) : null}
      {facts?.label === 'unreadable' ? (
        <Text variant="footnote" color={theme.uncertain} style={{ marginTop: 10 }}>
          The label could not be read for this item. These numbers are not from the label.
        </Text>
      ) : null}
      {canAddLabel && offersLabelPhoto(row, facts) && facts?.label !== 'reading' ? (
        <View style={{ marginTop: 10, alignItems: 'flex-start' }}>
          <Button
            title="Add Label Photo"
            icon="camera"
            variant="secondary"
            size="small"
            onPress={() => router.push({ pathname: '/camera', params: { addTo: row.id } })}
          />
        </View>
      ) : null}
    </View>
  )
}

function Thumbnail({ uri, dimmed }: { uri: string; dimmed?: boolean }) {
  const theme = useTheme()
  // A photo that has since been removed (or never finished writing) falls back
  // to the placeholder instead of an empty frame.
  const [broken, setBroken] = useState(false)
  if (uri && !broken) {
    return (
      <Image
        source={{ uri }}
        style={[styles.photo, dimmed && { opacity: 0.5 }]}
        contentFit="cover"
        onError={() => setBroken(true)}
        accessibilityIgnoresInvertColors
        accessibilityLabel="Your photo"
      />
    )
  }
  return (
    <View
      style={[styles.photo, styles.photoPlaceholder, { backgroundColor: theme.bgSunken }]}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    >
      <Icon name="scan" size={44} color={theme.textMuted} />
    </View>
  )
}

/** Where a row's numbers came from, and where its amount did. Always visible. */
function SourceLine({ row }: { row: Pick<IngredientRow, 'origin' | 'sourceUrl' | 'isEstimate' | 'sourceFoodId' | 'gramPathway'> }) {
  const theme = useTheme()
  const { text, tone, icon } = rowSource(row)
  const uncertain = tone === 'uncertain'
  return (
    <View style={styles.source}>
      <Icon name={icon} size={12} color={uncertain ? theme.uncertain : theme.textMuted} scaleWithText />
      {uncertain ? (
        <Text variant="footnote" weight="600" color={theme.uncertain}>
          {text}
        </Text>
      ) : (
        <Text variant="footnote" tone="secondary">
          {text}
        </Text>
      )}
    </View>
  )
}

/**
 * Fiber, sugar, sodium and the health score. The score is arithmetic from
 * @nutai/totals — tap it and every point shows its named rule. It shows only
 * when the user turned it on in Profile (`scoreFor` set), and it is scored for
 * their goal: someone gaining is never marked down for calorie-dense food.
 */
function NutrientsCard({
  totals,
  grams,
  stacked,
  scoreFor,
}: {
  totals: Parameters<typeof healthScore>[0]
  grams: number
  stacked: boolean
  scoreFor?: Goal
}) {
  const theme = useTheme()
  const [showWhy, setShowWhy] = useState(false)
  const hs = scoreFor ? healthScore(totals, grams > 0 ? grams : undefined, scoreFor) : null
  return (
    <View style={[styles.card, { backgroundColor: theme.bgElevated }]}>
      <View style={[styles.microRow, stacked && styles.stack]}>
        {[
          { label: 'Fiber', value: totals.fiber_g, unit: 'g' },
          { label: 'Sugar', value: totals.sugar_g, unit: 'g' },
          { label: 'Sodium', value: totals.sodium_mg, unit: 'mg' },
        ].map((m) => (
          <View key={m.label} style={stacked ? styles.stackedMetric : { flex: 1 }}>
            <Text variant="footnote" tone="secondary">
              {m.label}
            </Text>
            <Metric value={String(Math.round(m.value))} unit={m.unit} size="small" />
          </View>
        ))}
      </View>
      {hs ? (
        <Pressable
          onPress={() => setShowWhy((v) => !v)}
          accessibilityRole="button"
          accessibilityLabel={`Meal score ${hs.score} out of 10`}
          accessibilityHint={showWhy ? 'Hides the reasons' : 'Shows the rules behind the score'}
          style={({ pressed }) => [styles.score, { borderTopColor: theme.border, opacity: pressed ? 0.6 : 1 }]}
        >
          <View style={styles.scoreHead}>
            <Icon name="health" size={16} color={theme.nutrition} scaleWithText />
            <Text variant="subheadline" weight="600" style={{ flex: 1 }}>
              Meal Score
            </Text>
            <Text variant="subheadline" weight="700" rounded>
              {hs.score}/10
            </Text>
            <Icon name="chevron" size={12} color={theme.textFaint} style={{ transform: [{ rotate: showWhy ? '90deg' : '0deg' }] }} />
          </View>
          <View style={[styles.track, { backgroundColor: theme.bgSunken }]}>
            <View style={[styles.trackFill, { width: `${hs.score * 10}%`, backgroundColor: theme.nutrition }]} />
          </View>
          {showWhy ? (
            <View style={{ marginTop: 8, gap: 3 }}>
              {hs.reasons.map((r) => (
                <Text key={r} variant="footnote" tone="secondary">
                  {r}
                </Text>
              ))}
              <Text variant="caption1" tone="tertiary" style={{ marginTop: 4 }}>
                Computed by fixed rules from these totals, never by the AI.
              </Text>
            </View>
          ) : null}
        </Pressable>
      ) : null}
    </View>
  )
}

/**
 * The web-lookup card under a row the corpus missed.
 *
 * Three states: a quiet "checking" line, a generated multiple-choice question
 * where EVERY option already carries its published nutrition (tapping is a
 * free local swap), and an Other row that runs one more search with whatever
 * the user typed.
 */
function WebLookupCard({ rowId, state }: { rowId: string; state: WebLookupState }) {
  const theme = useTheme()
  const [reopened, setReopened] = useState(false)
  const [otherOpen, setOtherOpen] = useState(false)
  const [otherText, setOtherText] = useState('')
  const scan = useScan()
  const mealId = scan.kind === 'ready' ? scan.result.meal.id : ''
  const doneResult = state.status === 'done' ? state.result : null
  // A new result (for example after Other) starts closed again.
  useEffect(() => setReopened(false), [doneResult])

  if (state.status === 'running') {
    return (
      <View style={styles.lookupQuiet}>
        <ActivityIndicator size="small" />
        <Text variant="footnote" tone="secondary">
          Checking the web for published nutrition…
        </Text>
      </View>
    )
  }
  if (state.status === 'failed') {
    return (
      <View style={{ marginTop: 10, gap: 8 }}>
        <Text variant="footnote" tone="secondary">
          {state.code
            ? `Couldn’t check the web for published nutrition (${errorLine(state.code)}). This item stays an AI estimate: edit it if it looks wrong.`
            : 'No published nutrition found online. This item stays an AI estimate: edit it if it looks wrong.'}
        </Text>
        {/* Never a dead end: the same search once more, at the user's own tap. */}
        <View style={{ alignItems: 'flex-start' }}>
          <Button title="Try Again" variant="secondary" size="small" onPress={() => void retryLookup(rowId)} />
        </View>
      </View>
    )
  }

  const result: WebLookupResult = state.result
  // An Other search that failed: the options found earlier stay, with one line saying so.
  const otherFailed = state.otherFailed ? (
    <Text variant="footnote" tone="secondary" style={{ marginTop: 6 }}>
      {state.otherFailed === 'LOOKUP-NO-KEY'
        ? 'Searching the web needs an API key. Add one in Profile, under Photo Scan, or pick an option.'
        : `Couldn’t search for that (${errorLine(state.otherFailed)}). Pick an option, or try other words.`}
    </Text>
  ) : null
  const view = lookupCardView({
    optionCount: result.options.length,
    hasQuestion: !!result.question,
    appliedIndex: state.appliedIndex,
    reopened,
  })
  if (view === 'none') return otherFailed
  if (view === 'not-right') {
    return (
      <>
        {otherFailed}
        <Pressable
          onPress={() => setReopened(true)}
          accessibilityRole="button"
          accessibilityLabel="Not right? Choose a different product"
          hitSlop={8}
          style={({ pressed }) => ({ alignSelf: 'flex-start', minHeight: MIN_TAP_TARGET, justifyContent: 'center', opacity: pressed ? 0.5 : 1 })}
        >
          {/* The same words and look as the row's own "Choose the food" menu. */}
          <Text variant="subheadline" weight="600" color={theme.uncertain}>
            Not right? Choose the food
          </Text>
        </Pressable>
      </>
    )
  }

  const submitOther = () => {
    if (otherText.trim()) void lookupOther(rowId, otherText.trim())
    setOtherOpen(false)
  }

  return (
    <View style={[styles.lookup, { backgroundColor: theme.uncertainBg }]}>
      <Text variant="subheadline" weight="600">
        {result.question ?? 'Which one was it?'}
      </Text>
      {result.source_url ? (
        <Text variant="footnote" tone="secondary" style={{ marginTop: 2 }}>
          Menu data from {domainOf(result.source_url)}
        </Text>
      ) : null}
      {otherFailed}

      <View style={{ marginTop: 10, gap: 6 }}>
        {result.options.map((opt) => (
          <Pressable
            key={opt.label}
            onPress={() => applyWebOption(mealId, rowId, opt, result.source_url)}
            accessibilityRole="button"
            accessibilityLabel={`${opt.label}${opt.serving_desc ? `, ${opt.serving_desc}` : ''}, ${Math.round(opt.calories_kcal)} kilocalories`}
            style={({ pressed }) => [styles.option, { backgroundColor: theme.bgElevated, opacity: pressed ? 0.7 : 1 }]}
          >
            <View style={{ flex: 1 }}>
              <Text variant="body">{opt.label}</Text>
              {opt.serving_desc ? (
                <Text variant="footnote" tone="secondary">
                  {opt.serving_desc}
                </Text>
              ) : null}
            </View>
            <Text variant="subheadline" tone="secondary" rounded>
              {Math.round(opt.calories_kcal)} kcal
            </Text>
          </Pressable>
        ))}

        {otherOpen ? (
          <View style={[styles.option, { backgroundColor: theme.bgElevated }]}>
            <TextInput
              autoFocus
              placeholder="Type what it was"
              placeholderTextColor={theme.textFaint}
              value={otherText}
              onChangeText={setOtherText}
              onSubmitEditing={submitOther}
              returnKeyType="search"
              accessibilityLabel="What it was"
              style={[typeScale.body, { flex: 1, color: theme.text, minHeight: MIN_TAP_TARGET }]}
            />
            <Pressable
              onPress={submitOther}
              accessibilityRole="button"
              accessibilityLabel="Search"
              style={({ pressed }) => ({ minWidth: MIN_TAP_TARGET, minHeight: MIN_TAP_TARGET, alignItems: 'center', justifyContent: 'center', opacity: pressed ? 0.5 : 1 })}
            >
              <Icon name="search" size={18} color={theme.tint} />
            </Pressable>
          </View>
        ) : (
          <Pressable
            onPress={() => setOtherOpen(true)}
            accessibilityRole="button"
            style={({ pressed }) => [styles.option, { backgroundColor: theme.bgElevated, opacity: pressed ? 0.7 : 1 }]}
          >
            <Text variant="body" tone="secondary">
              Other…
            </Text>
          </Pressable>
        )}
      </View>
    </View>
  )
}

const styles = StyleSheet.create({
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24 },
  failedActions: { alignSelf: 'stretch', gap: 10 },
  pastDay: { marginTop: 12, gap: 8 },
  card: { marginTop: 12, padding: 16, borderRadius: CARD_RADIUS, borderCurve: 'continuous' },
  chipLine: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', columnGap: 12, rowGap: 6, marginTop: 8 },
  microRow: { flexDirection: 'row', gap: 8 },
  score: { marginTop: 12, paddingTop: 12, borderTopWidth: StyleSheet.hairlineWidth },
  scoreHead: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  track: { height: 6, borderRadius: 3, marginTop: 8, overflow: 'hidden' },
  trackFill: { height: 6, borderRadius: 3 },
  qHead: { flexDirection: 'row', gap: 8, alignItems: 'flex-start' },
  chipRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 12 },
  chip: { paddingHorizontal: 16, paddingVertical: 6, minHeight: MIN_TAP_TARGET, borderRadius: 24, borderWidth: 2, justifyContent: 'center' },
  assumption: { flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 32 },
  sectionHeader: { marginTop: 24, marginBottom: 4, marginHorizontal: LIST_INSET },
  sectionHint: { marginBottom: 10, marginHorizontal: LIST_INSET },
  ingredient: { padding: 14, borderRadius: CARD_RADIUS - 6, borderCurve: 'continuous' },
  ingredientTop: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  // Accessibility sizes: the name takes the full width, the controls sit under it.
  ingredientStacked: { gap: 10 },
  ingredientControls: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  rowToggle: { minHeight: MIN_TAP_TARGET },
  disclosure: { flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: MIN_TAP_TARGET, marginTop: 16, paddingHorizontal: LIST_INSET },
  portionRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 10 },
  portionChip: { paddingHorizontal: 12, minHeight: MIN_TAP_TARGET, minWidth: 52, borderRadius: 999, alignItems: 'center', justifyContent: 'center' },
  addItem: { marginTop: 14, alignItems: 'flex-start' },
  stack: { flexDirection: 'column', gap: 10 },
  stackedMetric: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 },
  source: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  gramField: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
    paddingHorizontal: 10,
    borderRadius: 10,
    // Same colour as the fill, except on a row still waiting for an amount.
    borderWidth: 1.5,
    minHeight: MIN_TAP_TARGET,
  },
  gramInput: { minWidth: 44, textAlign: 'right', paddingVertical: 8 },
  remove: { width: MIN_TAP_TARGET, height: MIN_TAP_TARGET, borderRadius: MIN_TAP_TARGET / 2, alignItems: 'center', justifyContent: 'center' },
  lookupQuiet: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 10 },
  lookup: { marginTop: 10, padding: 12, borderRadius: 14 },
  option: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 12,
    minHeight: MIN_TAP_TARGET,
    borderRadius: 12,
  },
  photo: { width: 160, height: 160, borderRadius: 24 },
  photoPlaceholder: { alignItems: 'center', justifyContent: 'center' },
  dock: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    gap: 10,
    paddingHorizontal: LIST_INSET,
    paddingTop: 10,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  dockRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  dockStacked: { flexDirection: 'column', gap: 10 },
  more: { alignSelf: 'center' },
})

