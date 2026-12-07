import { router, Stack, useFocusEffect, useLocalSearchParams } from 'expo-router'
import { useCallback, useMemo, useRef, useState } from 'react'
import { AccessibilityInfo, ActivityIndicator, Platform, Pressable, StyleSheet, View } from 'react-native'
import {
  addsText,
  closesText,
  EATING_OUT_BAND_HALF_PCT,
  eatingOutSource,
  HOME_BAND_HALF_PCT,
  logOption,
  PinButton,
  PORTION_STEPS,
  rankCandidates,
  saveOption,
  undoLog,
  useCoach,
  type CoachState,
  type FastMealPlace,
  type FastMealTag,
  type Macros,
  type MealOption,
} from '../src/features/coach'
import { sumMacros } from '../src/features/coach/fast-meals'
import { rowLineText } from '../src/features/coach/format'
import {
  deleteMeal,
  deleteSavedMeal,
  listSavedMeals,
  logSavedMeal,
  restoreSavedMeal,
  type SavedMealRecord,
} from '../src/data/repo'
import { named } from '../src/diagnostics/errors'
import { StaplesList } from '../src/features/coach/StaplesList'
import { areaColor, areaSoft } from '../src/theme/area'
import { layout, space } from '../src/theme/tokens'
import { ActionMenu } from '../src/ui/ActionMenu'
import { CARD_RADIUS } from '../src/ui/Card'
import type { IngredientRow } from '@nutai/core-schema'
import { useTheme } from '../src/theme/ThemeProvider'
import { haptics } from '../src/ui/haptics'
import { Icon } from '../src/ui/Icon'
import { useLargeText } from '../src/ui/useLargeText'
import { Button } from '../src/ui/Button'
import { ListItem, ListRow, ListSection } from '../src/ui/List'
import { MenuPicker } from '../src/ui/MenuPicker'
import { Notice } from '../src/ui/Notice'
import { ScrollScreen } from '../src/ui/ScrollScreen'
import { Segmented } from '../src/ui/Segmented'
import { SheetActions } from '../src/ui/SheetActions'
import { Text } from '../src/ui/Text'
import { loggedMessage } from '../src/data/log-day'
import { showUndo, UndoBar } from '../src/ui/UndoBar'
import { closeModal } from '../src/ui/useCloseModal'

const PLACES: ReadonlyArray<{ value: FastMealPlace; label: string }> = [
  { value: 'home', label: 'At Home' },
  { value: 'eating-out', label: 'Eating Out' },
  { value: 'grab-and-go', label: 'Grab and Go' },
]

type Filter = 'all' | Exclude<FastMealTag, 'snack' | 'eating-out' | 'grab-and-go'>

const TAG_FILTERS: ReadonlyArray<{ value: Exclude<Filter, 'all'>; label: string }> = [
  { value: 'no-cook', label: 'No Cooking' },
  { value: '5-min', label: '5 Minutes' },
  { value: 'high-calorie', label: 'High Calorie' },
  { value: 'lean', label: 'Lean' },
  { value: 'portable', label: 'Portable' },
  { value: 'budget', label: 'Budget' },
  { value: 'vegetarian', label: 'Vegetarian' },
]

const scaled = (m: Macros, by: number): Macros => ({ kcal: m.kcal * by, protein_g: m.protein_g * by, carbs_g: m.carbs_g * by, fat_g: m.fat_g * by })
const pct = (half: number) => `±${Math.round(half * 100)}%`

/** Eating-out title and note, all from `eatingOutSource` so the row, the notice title and its text agree. */
const EATING_OUT_TITLE = { generic: 'Generic Estimate', assembled: 'Built from Plain Foods' } as const

function eatingOutNote(meal: MealOption): string {
  const range = `Recipes and portions vary, so each item is logged with a wider range (about ${pct(EATING_OUT_BAND_HALF_PCT)}) than a meal you put together yourself (about ${pct(HOME_BAND_HALF_PCT)}).`
  return eatingOutSource(meal.fast!) === 'generic'
    ? `This is USDA’s generic figure for this kind of order, not any one restaurant’s menu. ${range}`
    : `Assembled from plain USDA foods; the restaurant’s recipe will differ. ${range}`
}

/** The numbers of the portion the row opens at, so the list and the detail sheet never disagree. */
const rowSubtitle = (meal: MealOption, portion: number) =>
  meal.fast!.place === 'eating-out'
    ? rowLineText(scaled(meal.macros, portion), portion, undefined, true)
    : rowLineText(scaled(meal.macros, portion), portion, meal.fast!.prepMinutes)

/** The last place chosen, kept for the app session so reopening the screen lands where the user was. */
let lastPlace: FastMealPlace = 'home'

type Tab = 'yours' | 'fast'
const TABS: ReadonlyArray<{ value: Tab; label: string }> = [
  { value: 'yours', label: 'Yours' },
  { value: 'fast', label: 'Fast' },
]
/** The segment chosen this app session; unset, the screen opens on Yours only when there is a saved meal. */
let lastTab: Tab | undefined

interface SavedRow {
  record: SavedMealRecord
  /** Null when the stored rows are empty or don't parse: the meal still shows, so it can be deleted. */
  macros: Macros | null
}

function savedRow(record: SavedMealRecord): SavedRow {
  try {
    const rows = JSON.parse(record.itemsJson) as IngredientRow[]
    return { record, macros: Array.isArray(rows) && rows.length > 0 ? sumMacros(rows) : null }
  } catch {
    return { record, macros: null }
  }
}

const PORTIONS = PORTION_STEPS.map((p) => ({ value: String(p), label: p === 0.5 ? '½' : p === 1.5 ? '1½' : String(p) }))

/**
 * Fast Meals: the no-cook library (at home, eating out, grab and go), pinned
 * meals first, the rest sorted by how well each closes what is left today. Opened again with `?id=` it is one meal's detail sheet, so the
 * system back gesture works without a second route.
 */
export default function FastMeals() {
  const { id, portion, tab: tabParam } = useLocalSearchParams<{ id?: string; portion?: string; tab?: string }>()
  const coach = useCoach()
  const [saved, setSaved] = useState<SavedRow[] | null>(null)
  const [tab, setTabState] = useState<Tab | undefined>(tabParam === 'fast' || tabParam === 'yours' ? tabParam : lastTab)
  const setTab = (next: Tab) => {
    lastTab = next
    setTabState(next)
  }
  // Reloaded on focus so a meal saved from a detail sheet shows up on return. Already ordered most used first.
  useFocusEffect(
    useCallback(() => {
      let alive = true
      void listSavedMeals().then(
        (list) => alive && setSaved(list.map(savedRow)),
        () => alive && setSaved([]),
      )
      return () => {
        alive = false
      }
    }, []),
  )

  const reloadSaved = () => listSavedMeals().then((list) => setSaved(list.map(savedRow)))
  // Chosen once, so deleting the last saved meal does not flip the screen to Fast under the finger.
  const firstTab = useRef<Tab | undefined>(undefined)

  if (!coach || saved === null) {
    return (
      <View style={styles.loading}>
        <ActivityIndicator />
      </View>
    )
  }
  const meal = id ? coach.fast.find((m) => m.fast?.id === id) : undefined
  firstTab.current ??= saved.length > 0 || coach.fast.some((m) => m.pinned) ? 'yours' : 'fast'
  return (
    <>
      <Stack.Screen options={{ title: 'My Meals' }} />
      {meal ? (
        <Detail meal={meal} initialPortion={Number(portion) || 1} proteinLeft={coach.input.remaining?.protein_g} />
      ) : (
        <MealsTabs tab={tab ?? firstTab.current} onTab={setTab} saved={saved} reloadSaved={reloadSaved} coach={coach} />
      )}
      <UndoBar />
    </>
  )
}

function MealsTabs({
  tab,
  onTab,
  saved,
  reloadSaved,
  coach,
}: {
  tab: Tab
  onTab: (t: Tab) => void
  saved: SavedRow[]
  reloadSaved: () => Promise<void>
  coach: CoachState
}) {
  const header = (
    <View style={styles.tabs}>
      <Segmented options={TABS} value={tab} onChange={onTab} accessibilityLabel="Your meals or fast meals" />
    </View>
  )
  return tab === 'yours' ? (
    <Yours header={header} saved={saved} reloadSaved={reloadSaved} pinned={coach.fast.filter((m) => m.pinned)} onFast={() => onTab('fast')} />
  ) : (
    <Browse coach={coach} header={header} />
  )
}

/**
 * Yours: saved meals and pinned fast meals as big cards, protein first, one tap to log, then the
 * staples list. Saved meals are managed here (Delete with Undo); /saved-foods redirects to this screen.
 */
function Yours({
  header,
  saved,
  reloadSaved,
  pinned,
  onFast,
}: {
  header: React.ReactNode
  saved: SavedRow[]
  reloadSaved: () => Promise<void>
  pinned: MealOption[]
  onFast: () => void
}) {
  const theme = useTheme()
  const [logging, setLogging] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  const fail = (message: string) => {
    setError(message)
    AccessibilityInfo.announceForAccessibility(message)
  }

  const logSaved = (m: SavedMealRecord) => {
    if (logging !== null) return
    setLogging(`saved-${m.id}`)
    void logSavedMeal(m.id)
      .then(
        (mealId) => {
          haptics.success()
          showUndo(loggedMessage(m.name), async () => {
            await deleteMeal(mealId)
          })
        },
        () => showUndo(`Couldn’t log ${m.name}. Nothing changed.`),
      )
      .finally(() => setLogging(null))
  }

  const logPinned = (meal: MealOption) => {
    if (logging !== null) return
    setLogging(meal.key)
    void logOption(meal, 1)
      .then(
        (mealId) => {
          haptics.success()
          showUndo(loggedMessage(meal.name), () => undoLog(mealId))
        },
        () => showUndo(`Couldn’t log ${meal.name}. Nothing changed.`),
      )
      .finally(() => setLogging(null))
  }

  // Undo instead of a confirmation: the meal comes back exactly as it was.
  async function onDelete(meal: SavedMealRecord) {
    setError(null)
    try {
      await deleteSavedMeal(meal.id)
      await reloadSaved()
      showUndo(`Deleted “${meal.name}”`, async () => {
        await restoreSavedMeal(meal)
        await reloadSaved()
      })
    } catch (e) {
      fail(named('SAVED-DELETE', `Couldn’t delete ${meal.name}. It is still in My Meals.`, e))
    }
  }

  return (
    <>
      <SheetActions cancel={{ label: 'Close', onPress: () => closeModal() }} />
      <ScrollScreen>
        {header}
        {error ? (
          <Notice tone="neutral" style={styles.notice}>
            {error}
          </Notice>
        ) : null}
        {saved.length === 0 && pinned.length === 0 ? (
          <View style={styles.empty}>
            <Icon name="bookmark" size={40} color={theme.textFaint} />
            <Text variant="subheadline" tone="secondary" align="center" style={{ marginTop: 10 }}>
              Save a meal from its detail screen, or pin a fast meal, and it shows up here.
            </Text>
            <View style={{ marginTop: 16 }}>
              <Button title="Browse Fast" variant="secondary" onPress={onFast} />
            </View>
          </View>
        ) : (
          <>
            <View style={styles.cards}>
              {saved.map(({ record: m, macros }) => (
                <MealCard
                  key={`saved-${m.id}`}
                  name={m.name}
                  macros={macros}
                  note={`Logged ${m.useCount} ${m.useCount === 1 ? 'time' : 'times'}`}
                  logging={logging === `saved-${m.id}`}
                  disabled={logging !== null}
                  onLog={() => logSaved(m)}
                  accessory={
                    <ActionMenu
                      accessibilityLabel={`More options for ${m.name}`}
                      actions={[{ label: 'Delete', icon: 'trash', destructive: true, onPress: () => void onDelete(m) }]}
                    />
                  }
                />
              ))}
              {pinned.map((meal) => (
                <MealCard
                  key={meal.key}
                  name={meal.name}
                  macros={meal.macros}
                  note={meal.fast!.place === 'eating-out' ? 'Pinned · Estimate' : 'Pinned'}
                  logging={logging === meal.key}
                  disabled={logging !== null}
                  onLog={() => logPinned(meal)}
                  onOpen={() => router.push({ pathname: '/fast-meals', params: { id: meal.fast!.id, portion: '1' } })}
                  accessory={<PinButton meal={meal} />}
                />
              ))}
            </View>
            {saved.length > 0 ? (
              <Text variant="footnote" tone="secondary" style={styles.footnote}>
                Relogging a saved meal uses your saved portions exactly, with no scan and no network request.
              </Text>
            ) : null}
          </>
        )}
        <StaplesList title="Your Staples" />
      </ScrollScreen>
    </>
  )
}

/** One meal as a big card on the soft protein colour: protein first, then the name, then a full-width Log button. */
function MealCard({
  name,
  macros,
  note,
  logging,
  disabled,
  onLog,
  onOpen,
  accessory,
}: {
  name: string
  macros: Macros | null
  note: string
  logging: boolean
  disabled: boolean
  onLog: () => void
  onOpen?: () => void
  accessory: React.ReactNode
}) {
  const theme = useTheme()
  const large = useLargeText()
  const detail = [
    macros ? `${Math.round(macros.kcal)} kcal · ${Math.round(macros.carbs_g)} g carbs · ${Math.round(macros.fat_g)} g fat` : 'Numbers unavailable',
    note,
  ].join(' · ')
  const label = `${name}, ${macros ? `${Math.round(macros.protein_g)} grams protein, ` : ''}${detail}`
  const body = (
    <>
      {macros ? (
        <Text variant="title1" weight="800" rounded tabular color={areaColor(theme, 'protein')}>
          {`${Math.round(macros.protein_g)} g protein`}
        </Text>
      ) : null}
      <Text variant="headline" numberOfLines={large ? undefined : 2}>
        {name}
      </Text>
      <Text variant="footnote" tone="secondary">
        {detail}
      </Text>
    </>
  )
  return (
    <View style={[styles.card, { backgroundColor: areaSoft(theme, 'protein') }]}>
      <View style={styles.cardTop}>
        {onOpen ? (
          <Pressable
            onPress={onOpen}
            accessibilityRole="button"
            accessibilityLabel={label}
            accessibilityHint="Opens the meal’s details"
            android_ripple={{ color: theme.border as string }}
            style={({ pressed }) => [styles.cardText, Platform.OS === 'ios' && pressed ? { opacity: 0.5 } : null]}
          >
            {body}
          </Pressable>
        ) : (
          <View style={styles.cardText} accessible accessibilityLabel={label}>
            {body}
          </View>
        )}
        {accessory}
      </View>
      <Button
        title={logging ? 'Logging…' : 'Log'}
        tint={areaColor(theme, 'protein')}
        block
        // No numbers ("Numbers unavailable"): nothing to log.
        disabled={disabled || !macros}
        accessibilityLabel={`Log ${name}`}
        onPress={onLog}
      />
    </View>
  )
}

function Browse({ coach, header }: { coach: CoachState; header: React.ReactNode }) {
  const [place, setPlace] = useState<FastMealPlace>(lastPlace)
  const [filter, setFilter] = useState<Filter>('all')
  const [logging, setLogging] = useState<string | null>(null)
  // The ranking input is frozen until the screen next gains focus, so a one-tap Log never re-sorts the list under the finger.
  const coachRef = useRef(coach)
  coachRef.current = coach
  const [rankInput, setRankInput] = useState(coach.input)
  useFocusEffect(useCallback(() => setRankInput(coachRef.current.input), []))

  const inPlace = useMemo(() => coach.fast.filter((m) => m.fast!.place === place), [coach, place])
  // Only the tags that split this group: a filter every meal passes, or none does, is not a choice.
  const filters = useMemo(
    () => [
      { value: 'all' as Filter, label: 'All' },
      ...TAG_FILTERS.filter((f) => {
        const n = inPlace.filter((m) => m.fast!.tags.includes(f.value)).length
        return n > 0 && n < inPlace.length
      }),
    ],
    [inPlace],
  )

  // Best fit for what is left today first; meals that do not fit keep the library order after them.
  const sorted = (shown: MealOption[]) => {
    const ranked = rankCandidates({ ...rankInput, candidates: shown })
    const fits = new Set(ranked.map((s) => s.candidate.key))
    return [
      ...ranked.map((s) => ({ meal: s.candidate, portion: s.multiplier })),
      ...shown.filter((m) => !fits.has(m.key)).map((meal) => ({ meal, portion: 1 })),
    ]
  }
  const pinned = useMemo(() => sorted(coach.fast.filter((m) => m.pinned)), [coach.fast, rankInput])
  const rows = useMemo(
    () => sorted(inPlace.filter((m) => !m.pinned && (filter === 'all' || m.fast!.tags.includes(filter)))),
      [inPlace, filter, rankInput],
  )

  const log = (meal: MealOption, portion: number) => {
    if (logging) return
    setLogging(meal.key)
    void logOption(meal, portion)
      .then(
        (mealId) => {
          haptics.success()
          showUndo(loggedMessage(meal.name), () => undoLog(mealId))
        },
        () => showUndo(`Couldn’t log ${meal.name}. Nothing changed.`),
      )
      .finally(() => setLogging(null))
  }

  const row = ({ meal, portion }: { meal: MealOption; portion: number }) => (
    <FastMealRow
      key={meal.key}
      meal={meal}
      portion={portion}
      logging={logging}
      onLog={() => log(meal, portion)}
      onOpen={() => router.push({ pathname: '/fast-meals', params: { id: meal.fast!.id, portion: String(portion) } })}
    />
  )

  return (
    <>
      <SheetActions cancel={{ label: 'Close', onPress: () => closeModal() }} />
      <ScrollScreen>
        {header}
        <ListSection footer={coach.next.sentence || undefined}>
          <ListItem>
            <Segmented
              options={PLACES}
              value={place}
              onChange={(next) => {
                lastPlace = next
                setPlace(next)
                setFilter('all')
              }}
              accessibilityLabel="Where you are eating"
            />
            {rankInput.remaining ? (
              <Text variant="footnote" tone="secondary" style={styles.sortNote}>
                Sorted by what closes today’s gap
              </Text>
            ) : null}
          </ListItem>
          {filters.length > 1 ? (
            <ListRow
              title="Show"
              accessory={<MenuPicker options={filters} value={filter} onChange={setFilter} accessibilityLabel="Filter fast meals" />}
            />
          ) : null}
          <ListRow
            title="Staples List"
            subtitle="The short shop behind your fast meals"
            icon="bowl"
            onPress={() => router.push('/staples')}
          />
        </ListSection>

        {pinned.length > 0 ? <ListSection title="Pinned">{pinned.map(row)}</ListSection> : null}

        <ListSection
          footer={
            coach.fast.length === 0
              ? 'The food database is not available, so there is nothing to show yet.'
              : place === 'eating-out'
                ? `Estimates, not any one restaurant’s menu: most use USDA’s generic restaurant and fast-food rows, a few are assembled from plain USDA foods, and each meal’s detail says which. Recipes and portions vary, so each is logged with a wider range (about ${pct(EATING_OUT_BAND_HALF_PCT)} per item) than a meal you put together yourself (about ${pct(HOME_BAND_HALF_PCT)}).`
                : 'Every number is computed from the bundled USDA food database. Tap the pin to keep a meal at the top.'
          }
        >
          {rows.map(row)}
          {rows.length === 0 && filter !== 'all' ? (
            <ListRow
              title="Show All"
              subtitle={`No other meals here match “${filters.find((f) => f.value === filter)?.label ?? filter}”.`}
              action
              onPress={() => setFilter('all')}
            />
          ) : null}
        </ListSection>
      </ScrollScreen>
    </>
  )
}

/**
 * One library row: tap the name to open the detail, tap Log to log it at the suggested portion.
 * At accessibility sizes it stacks: name, numbers, then a full-width Log button.
 */
function FastMealRow({
  meal,
  portion,
  logging,
  onLog,
  onOpen,
}: {
  meal: MealOption
  portion: number
  logging: string | null
  onLog: () => void
  onOpen: () => void
}) {
  const theme = useTheme()
  const large = useLargeText()
  const subtitle = rowSubtitle(meal, portion)
  const logButton = (
    <Button
      title={logging === meal.key ? 'Logging…' : 'Log'}
      variant="secondary"
      size="small"
      block={large}
      disabled={logging !== null}
      accessibilityLabel={`Log ${meal.name}`}
      onPress={onLog}
    />
  )
  return (
    <View style={large ? styles.rowLarge : styles.row}>
      <View style={styles.rowMain}>
        <Pressable
          onPress={onOpen}
          accessibilityRole="button"
          accessibilityLabel={`${meal.name}, ${subtitle}`}
          accessibilityHint="Opens the meal’s details"
          android_ripple={{ color: theme.border as string }}
          style={({ pressed }) => [styles.rowText, Platform.OS === 'ios' && pressed ? { opacity: 0.5 } : null]}
        >
          <Text variant="body" numberOfLines={large ? undefined : 1}>
            {meal.name}
          </Text>
          <Text variant={Platform.OS === 'ios' ? 'footnote' : 'subheadline'} tone="secondary" style={styles.sub}>
            {subtitle}
          </Text>
        </Pressable>
        <PinButton meal={meal} />
        {large ? null : logButton}
      </View>
      {large ? logButton : null}
    </View>
  )
}

function Detail({ meal, initialPortion, proteinLeft }: { meal: MealOption; initialPortion: number; proteinLeft: number | undefined }) {
  const [portion, setPortion] = useState(initialPortion)
  const [busy, setBusy] = useState(false)
  const [saved, setSaved] = useState(false)
  const m = meal.macros
  const eatingOut = meal.fast!.place === 'eating-out'

  const log = () => {
    if (busy) return
    setBusy(true)
    void logOption(meal, portion).then(
      (mealId) => {
        // Home shows the bar: both sheets close so the new total is what the user sees.
        showUndo(loggedMessage(meal.name), () => undoLog(mealId))
        router.dismissAll()
      },
      () => {
        setBusy(false)
        showUndo(`Couldn’t log ${meal.name}. Nothing changed.`)
      },
    )
  }

  const save = () => {
    if (busy || saved) return
    setBusy(true)
    void saveOption(meal, portion)
      .then(
        () => {
          setSaved(true)
          showUndo(`Added ${meal.name} to My Meals`)
        },
        () => showUndo(`Couldn’t save ${meal.name}. Nothing changed.`),
      )
      .finally(() => setBusy(false))
  }

  return (
    <>
      <Stack.Screen options={{ title: 'Fast Meal' }} />
      <SheetActions cancel={{ label: 'Close', onPress: () => closeModal() }} />
      <ScrollScreen>
        <ListSection>
          <ListItem>
            <Text variant="title3" weight="600" accessibilityRole="header">
              {meal.name}
            </Text>
            <Text variant="subheadline" tone="secondary" style={styles.sub}>
              {`${eatingOut ? '' : `About ${meal.fast!.prepMinutes} min · `}${addsText(scaled(m, portion))}`}
            </Text>
            {closesText(m.protein_g * portion, proteinLeft) ? (
              <Text variant="subheadline" tone="secondary">
                {closesText(m.protein_g * portion, proteinLeft)}
              </Text>
            ) : null}
          </ListItem>
          <ListRow title="Carbs" value={`${Math.round(m.carbs_g * portion)} g`} />
          <ListRow title="Fat" value={`${Math.round(m.fat_g * portion)} g`} />
          <ListRow title={meal.pinned ? 'Pinned to Top of Fast' : 'Pin to Top of Fast'} accessory={<PinButton meal={meal} />} />
        </ListSection>

        {eatingOut ? (
          <Notice tone="uncertain" title={EATING_OUT_TITLE[eatingOutSource(meal.fast!)]} style={styles.notice}>
            {eatingOutNote(meal)}
          </Notice>
        ) : null}

        <ListSection title="Portion">
          <ListItem>
            <Segmented options={PORTIONS} value={String(portion)} onChange={(v) => setPortion(Number(v))} accessibilityLabel="Portion" />
          </ListItem>
        </ListSection>

        <ListSection
          title="Ingredients"
          footer="Weights are a typical portion, not weighed. Nutrition comes from the USDA rows named under each ingredient."
        >
          {meal.rows.map((row, i) => (
            <ListRow
              key={row.id}
              title={row.displayName}
              subtitle={meal.fast!.sourceNames[i] ?? ''}
              value={`${Math.round(row.grams * portion)} g`}
            />
          ))}
        </ListSection>

        <View style={styles.actions}>
          <Button title={busy ? 'Working…' : 'Log'} block disabled={busy} accessibilityLabel={`Log ${meal.name}`} onPress={log} />
          <Button
            title={saved ? 'In My Meals' : 'Add to My Meals'}
            variant="secondary"
            block
            disabled={busy || saved}
            onPress={save}
          />
        </View>
      </ScrollScreen>
    </>
  )
}

const styles = StyleSheet.create({
  loading: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  sub: { marginTop: 2 },
  sortNote: { marginTop: 8 },
  row: { paddingHorizontal: 16, paddingVertical: 8 },
  rowLarge: { paddingHorizontal: 16, paddingVertical: 12, gap: 10 },
  rowMain: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  rowText: { flex: 1, paddingVertical: 4 },
  notice: { marginHorizontal: 16, marginTop: 20 },
  actions: { marginHorizontal: 16, marginTop: 24, gap: 10 },
  tabs: { marginHorizontal: 16, marginTop: 12 },
  empty: { alignItems: 'center', paddingHorizontal: 32, paddingTop: 48 },
  cards: { marginHorizontal: 16, marginTop: 20, gap: space.md },
  card: { gap: space.md, padding: layout.cardPadding, borderRadius: CARD_RADIUS, borderCurve: 'continuous' },
  cardTop: { flexDirection: 'row', alignItems: 'flex-start', gap: space.sm },
  cardText: { flex: 1, gap: 2 },
  footnote: { marginHorizontal: 16, marginTop: 8 },
})
