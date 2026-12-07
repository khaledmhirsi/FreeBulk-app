import { router, Stack, useLocalSearchParams, useNavigation, type NativeStackNavigationProp } from 'expo-router'
import { usePreventRemove, type ParamListBase } from 'expo-router/react-navigation'
import { useEffect, useMemo, useRef, useState } from 'react'
import { AccessibilityInfo, ActivityIndicator, Keyboard, Platform, Pressable, StyleSheet, TextInput, View } from 'react-native'
import type { SearchBarCommands } from 'react-native-screens'
import type { DbAdapter } from '@nutai/db-adapter'
import { searchFoods, type ScoredCandidate } from '@nutai/resolver'
import { nutritionCorpusInfo, openNutritionDb } from '../src/db/expo-adapter'
import { loggedMessage, logNow } from '../src/data/log-day'
import { logSlot, setLogSlot } from '../src/data/log-slot'
import { db, deleteMeal } from '../src/data/repo'
import { resolveSelection } from '../src/data/food-search-select'
import { logManualFood, type ManualFoodSelection } from '../src/data/manual-food'
import { parseAmount } from '../src/scan/amount-core'
import { addFood } from '../src/scan/store'
import { areaColor } from '../src/theme/area'
import { useTheme } from '../src/theme/ThemeProvider'
import { MIN_TAP_TARGET } from '../src/theme/tokens'
import { BigButton } from '../src/ui/BigButton'
import { Button } from '../src/ui/Button'
import { Metric } from '../src/ui/Card'
import { Icon } from '../src/ui/Icon'
import { ListRow, ListSection } from '../src/ui/List'
import { Notice } from '../src/ui/Notice'
import { ScrollScreen } from '../src/ui/ScrollScreen'
import { SheetActions } from '../src/ui/SheetActions'
import { Text } from '../src/ui/Text'
import { typeScale } from '../src/ui/typography'
import { showUndo } from '../src/ui/UndoBar'
import { named } from '../src/diagnostics/errors'

const MULTIPLES = [0.5, 1, 1.5, 2] as const
const fmt = (n: number) => Math.round(n).toLocaleString()
const gramsText = (g: number) => String(Math.round(g * 10) / 10)

/**
 * Search Foods — the library that replaces the incumbent's `Groups` social feed.
 *
 * Also the honest way to test the whole resolution stack on device WITHOUT an
 * API key: the query runs through the real `@nutai/resolver` (FTS5 candidates,
 * six-signal scoring) against the bundled USDA corpus. Everything here is local.
 * No network request is made by this screen, ever.
 *
 * A tap on a result resolves its default serving and per-100 g snapshot from
 * the read-only corpus (`resolveSelection`) and opens the amount step; "Log"
 * writes it to today (`logManualFood`). Both are pure, DB-only functions
 * covered by food-search-select.test.ts.
 */
export default function FoodSearch() {
  const theme = useTheme()
  const searchBar = useRef<SearchBarCommands>(null)
  // `pick=result`: opened from the scan review's Add Item. The amount step
  // then adds the food to that meal instead of logging it on its own.
  const forResult = useLocalSearchParams<{ pick?: string }>().pick === 'result'

  const [nutrition, setNutrition] = useState<DbAdapter | null>(null)
  const [corpus, setCorpus] = useState<{ foods: number; portions: number; builtAt: string | null } | null>(null)
  const [query, setQuery] = useState('')
  const [results, setResults] = useState<ScoredCandidate[]>([])
  /** Protein per 100 g by food id, for the rows on screen. */
  const [protein, setProtein] = useState<ReadonlyMap<string, number | null>>(new Map())
  const [busy, setBusy] = useState(false)
  const [selectingId, setSelectingId] = useState<string | null>(null)
  const [picked, setPicked] = useState<ManualFoodSelection | null>(null)
  const [error, setError] = useState<string | null>(null)

  // Back (Android hardware or gesture, iOS sheet swipe) from the amount step returns to the
  // results with the query intact; the next back closes. Close and Log leave for real.
  const navigation = useNavigation<NativeStackNavigationProp<ParamListBase>>()
  const leaving = useRef(false)
  usePreventRemove(picked != null, ({ data }) => {
    if (leaving.current) navigation.dispatch(data.action)
    else setPicked(null)
  })
  function close() {
    leaving.current = true
    router.back()
  }

  // `autoFocus` fires when the native search view is created, which a replace from the
  // camera's full-screen modal can land mid-transition; focusing once the screen has
  // appeared works for every way in.
  useEffect(
    () =>
      navigation.addListener('transitionEnd', (e) => {
        if (!e.data.closing) searchBar.current?.focus()
      }),
    [navigation],
  )

  useEffect(() => {
    let alive = true
    ;(async () => {
      const handle = await openNutritionDb()
      const info = await nutritionCorpusInfo(handle)
      if (!alive) return
      setNutrition(handle)
      setCorpus(info)
    })()
    return () => {
      alive = false
    }
  }, [])

  useEffect(() => {
    // Typing a new search leaves the amount step and goes back to results.
    setPicked(null)
    if (!nutrition || query.trim().length < 2) {
      setResults([])
      return
    }
    let alive = true
    setBusy(true)
    const timer = setTimeout(async () => {
      const rows = await searchFoods(nutrition, query.trim())
      // Rows lead with protein. The candidate query carries energy only, so read
      // protein per 100 g for these rows from the same bundled table.
      const proteins = rows.length
        ? await nutrition.all<{ foodId: string; proteinG: number | null }>(
            `SELECT id AS foodId, protein_g AS proteinG FROM foods WHERE id IN (${rows.map(() => '?').join(',')})`,
            rows.map((r) => r.foodId),
          )
        : []
      if (!alive) return
      setProtein(new Map(proteins.map((p) => [String(p.foodId), p.proteinG])))
      setResults(rows)
      setBusy(false)
    }, 180)
    return () => {
      alive = false
      clearTimeout(timer)
    }
  }, [nutrition, query])

  function fail(message: string) {
    setError(message)
    AccessibilityInfo.announceForAccessibility(message)
  }

  async function handleSelect(candidate: ScoredCandidate) {
    if (!nutrition || selectingId != null) return
    setSelectingId(candidate.foodId)
    setError(null)
    try {
      setPicked(await resolveSelection(nutrition, candidate))
      // The amount step and its Log button sit where the keyboard would be.
      searchBar.current?.blur()
      Keyboard.dismiss()
    } catch (e) {
      fail(named('SEARCH-OPEN', `Couldn’t open ${candidate.name}. Try again.`, e))
    } finally {
      setSelectingId(null)
    }
  }

  const corpusLine = useMemo(() => {
    if (!corpus) return 'Loading the food database…'
    if (corpus.foods === 0) return 'The food database is missing from this install. Reinstall FreeBulk.'
    return `${corpus.foods.toLocaleString()} foods · ${corpus.portions.toLocaleString()} portion weights · USDA, CC0`
  }, [corpus])

  const searching = query.trim().length >= 2

  return (
    <>
      <Stack.Screen
        options={{
          headerSearchBarOptions: {
            ref: searchBar,
            placeholder: 'Search foods, try “chicken breast”',
            autoFocus: true,
            // Android's search view otherwise eats back to collapse and clear itself, so back from
            // the amount step wiped the query instead of reaching the screen's back handling above.
            disableBackButtonOverride: true,
            hideWhenScrolling: false,
            autoCapitalize: 'none',
            ...(Platform.OS === 'ios' ? { placement: 'stacked' as const } : {}),
            onChangeText: (e) => setQuery(e.nativeEvent.text),
          },
        }}
      />
      {/* Closing is not the primary action here: logging is, and it lives in the amount step. */}
      <SheetActions cancel={{ label: 'Close', onPress: close }} />
      <ScrollScreen keyboardDismissMode="on-drag" automaticallyAdjustKeyboardInsets>
        {error ? <Notice tone="neutral" style={styles.notice}>{error}</Notice> : null}

        {picked ? (
          <PortionStep key={picked.foodId} selection={picked} onBack={() => setPicked(null)} onClose={close} onError={fail} forResult={forResult} />
        ) : !searching ? (
          <View style={styles.empty}>
            <Icon name="search" size={40} color={theme.textFaint} />
            <Text variant="title3" align="center" style={{ marginTop: 10 }}>
              Search the Food Database
            </Text>
            <Text variant="subheadline" tone="secondary" align="center" style={{ marginTop: 4 }}>
              Tap a result, set the amount, and log it for today. Works offline, no key needed.
            </Text>
            <Text variant="footnote" tone={corpus?.foods === 0 ? 'secondary' : 'tertiary'} align="center" style={{ marginTop: 12 }}>
              {corpusLine}
            </Text>
          </View>
        ) : busy && results.length === 0 ? (
          <View style={styles.empty}>
            <ActivityIndicator />
          </View>
        ) : results.length === 0 ? (
          <View style={styles.empty}>
            <Text variant="title3" align="center">
              No Results
            </Text>
            <Text variant="subheadline" tone="secondary" align="center" style={{ marginTop: 4 }}>
              Nothing matched. Try a simpler name, or use Quick Add to type the numbers.
            </Text>
          </View>
        ) : (
          <ListSection footer={corpusLine}>
            {results.map((r) => {
              // Protein first, then energy: both per 100 g, straight from the corpus row.
              const p = protein.get(String(r.foodId))
              const kcal = r.energyKcal != null ? Math.round(r.energyKcal) : null
              return (
                <ListRow
                  key={r.foodId}
                  testID={`food-search-row-${r.foodId}`}
                  title={r.name}
                  icon="food"
                  iconColor={areaColor(theme, 'food')}
                  subtitle={`${p != null ? `${Math.round(p)} g protein · ` : ''}${kcal != null ? `${kcal} kcal / 100 g` : 'energy not reported'}${r.brand ? ` · ${r.brand}` : ''}`}
                  accessibilityLabel={`${r.name}${r.brand ? `, ${r.brand}` : ''}${p != null ? `, ${Math.round(p)} grams protein` : ''}, ${kcal != null ? `${kcal} kilocalories per 100 grams` : 'energy not reported'}`}
                  accessibilityHint="Opens the amount, then Log"
                  disabled={selectingId != null && selectingId !== r.foodId}
                  onPress={() => void handleSelect(r)}
                  {...(selectingId === r.foodId ? { accessory: <ActivityIndicator /> } : {})}
                />
              )
            })}
          </ListSection>
        )}
      </ScrollScreen>
    </>
  )
}

/**
 * How much, then Log. The default serving is preselected; ×0.5 to ×2 are one
 * tap, and the grams field takes anything else. The numbers shown are the
 * corpus row's per-100 g values times the grams, the same arithmetic the log uses.
 */
function PortionStep({
  selection,
  onBack,
  onClose,
  onError,
  forResult,
}: {
  selection: ManualFoodSelection
  onBack: () => void
  onClose: () => void
  onError: (message: string) => void
  forResult: boolean
}) {
  const theme = useTheme()
  const serving = selection.grams
  const [text, setText] = useState(gramsText(serving))
  const [logging, setLogging] = useState(false)
  // A ref, not state: a second tap in the same frame must see the first. It resets only when a log fails; Add to Meal closes the screen.
  const sent = useRef(false)

  const parsed = parseAmount(text)
  const valid = parsed != null
  const grams = parsed ?? Number.NaN
  const n = selection.nutrientSnapshot
  const at = (per100: number) => (valid ? fmt((per100 * grams) / 100) : '–')

  async function log() {
    if (!valid || logging || sent.current) return
    sent.current = true
    if (forResult) {
      addFood({ ...selection, grams })
      onClose()
      return
    }
    setLogging(true)
    try {
      const mealId = await logManualFood(await db(), { ...selection, grams }, logNow(), logSlot())
      setLogSlot(null)
      showUndo(loggedMessage(selection.displayName), async () => {
        await deleteMeal(mealId)
      })
      onClose()
    } catch (e) {
      onError(named('SEARCH-LOG', `Couldn’t log ${selection.displayName}. Nothing was added. Try again.`, e))
      sent.current = false
      setLogging(false)
    }
  }

  return (
    <View style={styles.portion}>
      <Text variant="title3" weight="600" accessibilityRole="header">
        {selection.displayName}
      </Text>
      <View accessible accessibilityLabel={`${at(n.kcal)} kilocalories. Protein ${at(n.protein_g)} grams, carbs ${at(n.carbs_g)} grams, fat ${at(n.fat_g)} grams`}>
        <Metric value={at(n.kcal)} unit="kcal" size="large" />
        <Text variant="subheadline" tone="secondary" tabular>
          Protein {at(n.protein_g)} g · Carbs {at(n.carbs_g)} g · Fat {at(n.fat_g)} g
        </Text>
      </View>

      <View style={styles.chips} accessibilityRole="radiogroup" accessibilityLabel="Servings">
        {MULTIPLES.map((k) => {
          const selected = valid && Math.abs(grams - serving * k) < 0.05
          return (
            <Pressable
              key={k}
              onPress={() => setText(gramsText(serving * k))}
              accessibilityRole="radio"
              accessibilityLabel={`${k} ${k === 1 ? 'serving' : 'servings'}, ${gramsText(serving * k)} grams`}
              accessibilityState={{ selected }}
              android_ripple={{ color: theme.border as string }}
              style={({ pressed }) => [
                styles.chip,
                { backgroundColor: selected ? theme.tint : theme.bgElevated },
                Platform.OS === 'ios' && pressed ? styles.pressed : null,
              ]}
            >
              <Text variant="callout" weight="600" color={selected ? theme.onTint : theme.text}>
                ×{k}
              </Text>
            </Pressable>
          )
        })}
      </View>

      <View style={[styles.gramsRow, { backgroundColor: theme.bgElevated }]}>
        <Text variant="body" style={{ flex: 1 }}>
          Amount
        </Text>
        <TextInput
          value={text}
          onChangeText={setText}
          keyboardType="decimal-pad"
          selectTextOnFocus
          maxLength={6}
          accessibilityLabel="Amount in grams"
          style={[typeScale.body, styles.gramsInput, { color: theme.text }]}
        />
        <Text variant="body" tone="secondary">
          g
        </Text>
      </View>
      <Text variant="footnote" tone="secondary" style={styles.hint}>
        {!valid
          ? 'Enter an amount between 1 and 5,000 g.'
          : selection.servingDescription
            ? `One serving: ${selection.servingDescription} (${gramsText(serving)} g).`
            : `One serving is ${gramsText(serving)} g.`}
      </Text>

      <BigButton title={forResult ? 'Add to Meal' : logging ? 'Logging…' : 'Log'} area="food" onPress={() => void log()} disabled={!valid || logging} />
      <Button title="Back to Results" variant="plain" onPress={onBack} />
    </View>
  )
}

const styles = StyleSheet.create({
  notice: { marginHorizontal: 16, marginTop: 12 },
  empty: { alignItems: 'center', paddingHorizontal: 32, paddingTop: 64 },
  portion: { paddingHorizontal: 16, paddingTop: 16, gap: 12 },
  chips: { flexDirection: 'row', gap: 8, marginTop: 4 },
  chip: {
    flex: 1,
    minHeight: MIN_TAP_TARGET,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 12,
    borderCurve: 'continuous',
    overflow: 'hidden',
  },
  gramsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    minHeight: 52,
    paddingHorizontal: 16,
    borderRadius: 16,
    borderCurve: 'continuous',
  },
  gramsInput: { minWidth: 72, textAlign: 'right', paddingVertical: 0 },
  hint: { marginTop: -4, paddingHorizontal: 4 },
  pressed: { opacity: 0.4 },
})
