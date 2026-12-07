import { router, useLocalSearchParams, useNavigation, type NativeStackNavigationProp } from 'expo-router'
import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from 'react'
import { AccessibilityInfo, ActivityIndicator, Keyboard, Platform, Pressable, StyleSheet, TextInput, View } from 'react-native'
import {
  deleteMeal,
  getMeal,
  localDate,
  logMealAgain,
  removeMealItem,
  restoreMeal,
  restoreItemGrams,
  setItemGrams,
  setMealSlot,
  type MealDetail,
  type MealItem,
} from '../src/data/repo'
import { mealTitle } from '@nutai/totals'
import { amountHint, gramsFromShown, shownAmount } from '../src/scan/amount-core'
import { extraText, gramsEdit, gramsToCommit, mealExtras, portionNote, previewMeal } from '../src/data/meals-core'
import { MacroChips, MealHeader, useLogData } from '../src/features/core'
import { PhotoActions } from '../src/photos/PhotoActions'
import { isMealPhotoEngine } from '../src/photos/photo-rules'
import { resolvePhoto } from '../src/scan/capture'
import type { EstimateReason } from '../src/scan/estimates-core'
import { itemTrustForMeal } from '../src/scan/estimates'
import { useTheme } from '../src/theme/ThemeProvider'
import { MIN_TAP_TARGET } from '../src/theme/tokens'
import { BigButton } from '../src/ui/BigButton'
import { CARD_RADIUS } from '../src/ui/Card'
import { Icon } from '../src/ui/Icon'
import { ListItem, ListRow, ListSection } from '../src/ui/List'
import { Notice } from '../src/ui/Notice'
import { ScrollScreen } from '../src/ui/ScrollScreen'
import { Segmented } from '../src/ui/Segmented'
import { SheetActions } from '../src/ui/SheetActions'
import { Text } from '../src/ui/Text'
import { typeScale } from '../src/ui/typography'
import { loggedMessage } from '../src/data/log-day'
import { showUndo, UndoBar } from '../src/ui/UndoBar'
import { useLargeText } from '../src/ui/useLargeText'
import { closeModal } from '../src/ui/useCloseModal'
import { named } from '../src/diagnostics/errors'

const SLOTS = [
  { value: 'breakfast', label: 'Breakfast' },
  { value: 'lunch', label: 'Lunch' },
  { value: 'dinner', label: 'Dinner' },
  { value: 'snack', label: 'Snack' },
] as const
type Slot = (typeof SLOTS)[number]['value']

const fmt = (n: number) => Math.round(n).toLocaleString()
/** Grams as typed: whole numbers stay whole, anything else keeps one decimal. */
const gramsText = (g: number) => String(Math.round(g * 10) / 10)

/** Where an item's numbers came from, in the user's words. */
function sourceLabel(item: MealItem): string {
  switch (item.portionSource) {
    case 'manual_custom':
      return 'Your estimate'
    case 'barcode':
      return 'Barcode'
    case 'label_ocr':
      return 'Nutrition label'
    case 'web_lookup':
      return 'Published nutrition facts'
    default:
      return item.source === 'corpus' ? 'Food database' : 'AI estimate'
  }
}

type ItemTrust = { reason: EstimateReason | null; bandHalfPct: number | null }

/**
 * The source, plus why the item counts toward Home's "includes N estimates" and
 * its range: "Food database · portion estimated ±38%". Same rule as that count.
 */
function trustLabel(item: MealItem, trust: ItemTrust | undefined): string {
  const source = sourceLabel(item)
  if (!trust?.reason) return source
  const range = (trust.bandHalfPct ?? 0) > 0.05 ? ` ±${Math.round(trust.bandHalfPct! * 100)}%` : ''
  // The source already says "AI estimate" or "Your estimate": only the range is new.
  const said = source.toLowerCase() === trust.reason
  return said ? `${source}${range}` : `${source} · ${trust.reason}${range}`
}

/** "Deleted Oats" for one item, "Deleted Lunch, 3 items" for more. */
function deletedText(meal: MealDetail | null | undefined, title: string): string {
  const items = meal?.items ?? []
  return items.length === 1 ? `Deleted ${items[0]!.name}` : items.length > 1 ? `Deleted ${title}, ${items.length} items` : `Deleted ${title}`
}

function whenLabel(meal: MealDetail): string {
  const time = new Date(meal.loggedAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
  const day =
    meal.localDate === localDate(Date.now())
      ? 'Today'
      : new Date(`${meal.localDate}T12:00:00`).toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' })
  return `${day} · ${time}`
}

/**
 * One logged meal: fix it, repeat it, save it, or delete it.
 *
 * Every number on screen is read back from the rows (snapshot × grams). Grams
 * are written when the field is left, not per keystroke: until then the totals
 * are a preview, and closing the sheet mid-edit writes nothing.
 * Delete, Remove and a grams change are immediate and answered with Undo, never a dialog.
 */

/**
 * How long a finished grams edit waits before it is written. The field also
 * "finishes" when the sheet is dismissed under it, and the dismissal can reach
 * JS a moment after the blur; the wait lets `leaving` be set first.
 */
const GRAMS_COMMIT_DELAY_MS = 250

export default function Meal() {
  const theme = useTheme()
  const { id } = useLocalSearchParams<{ id: string }>()
  const mealId = Number(id)
  const loaded = useLogData<MealDetail | null | undefined>(
    useCallback(() => (Number.isInteger(mealId) ? getMeal(mealId) : Promise.resolve(null)), [mealId]),
    undefined,
  )
  const trust = useLogData(
    useCallback(() => (Number.isInteger(mealId) ? itemTrustForMeal(mealId) : Promise.resolve(new Map<number, ItemTrust>())), [mealId]),
    new Map<number, ItemTrust>(),
  )
  const [error, setError] = useState<string | null>(null)
  const busy = useRef(false)
  // Done runs once: a second fast tap would close a second time and pop past the sheet.
  const finishing = useRef(false)
  // While the sheet slides away after a delete, keep showing the meal rather than "not found".
  const closing = useRef(false)
  const last = useRef<MealDetail | null>(null)
  if (loaded) last.current = loaded
  const logged = loaded === null && closing.current ? last.current : loaded

  // Grams typed but not yet written, by item id. Only ever a preview of the totals.
  const [drafts, setDrafts] = useState<Record<number, number>>({})
  const setDraft = useCallback((itemId: number, grams: number | null) => {
    setDrafts((d) => {
      if ((d[itemId] ?? null) === grams) return d
      const { [itemId]: _dropped, ...rest } = d
      return grams == null ? rest : { ...rest, [itemId]: grams }
    })
  }, [])
  const meal = logged ? previewMeal(logged, drafts) : logged
  const isMealPhoto = isMealPhotoEngine(meal?.engineId ?? null)
  const photoUri = meal?.photoUri ?? null
  const photo = useMemo(() => (isMealPhoto ? resolvePhoto(photoUri) : null), [isMealPhoto, photoUri])

  // True once the sheet is on its way out (Close, swipe down, system back): a field that loses focus then is abandoned.
  const leaving = useRef(false)
  const navigation = useNavigation<NativeStackNavigationProp<Record<string, object | undefined>>>()
  useEffect(() => {
    const offs = [
      navigation.addListener('beforeRemove', () => {
        leaving.current = true
      }),
      // closing is false again when a swipe-down is cancelled.
      navigation.addListener('transitionStart', (e) => {
        leaving.current = e.data.closing
      }),
    ]
    return () => offs.forEach((off) => off())
  }, [navigation])

  /** Run one write; resolves false when it failed. A failure is shown, named, and leaves the log as it was. */
  async function write(what: string, fn: () => Promise<void>, exclusive = true): Promise<boolean> {
    if (exclusive && busy.current) return false
    if (exclusive) busy.current = true
    setError(null)
    try {
      await fn()
      return true
    } catch (e) {
      closing.current = false
      const message = `Couldn’t ${what}. Nothing was changed. Try again.`
      setError(named('MEAL-EDIT', message, e))
      AccessibilityInfo.announceForAccessibility(message)
      return false
    } finally {
      if (exclusive) busy.current = false
    }
  }

  // What this screen last wrote per item, and that write. It stands in for the logged value until a
  // re-read shows it, so a draft that arrives twice (the field's delayed commit and commitDrafts) is written once.
  const written = useRef<Record<number, { grams: number; done: Promise<boolean> }>>({})

  /**
   * Write one grams change, with Undo back to the value it replaced. The one path every commit takes.
   * Resolves false when nothing was written because the sheet is closing or the write failed.
   */
  const commitGrams = (itemId: number, draft: number, closing = leaving.current): Promise<boolean> => {
    const item = last.current?.items.find((i) => i.id === itemId)
    if (!item) return Promise.resolve(true)
    const prior = written.current[itemId]
    const grams = gramsToCommit({ text: String(draft), logged: item.grams, closing, lastCommitted: prior?.grams ?? null })
    // Nothing to write. A draft already on its way is done when that write is.
    if (grams == null) return closing ? Promise.resolve(false) : (prior?.done ?? Promise.resolve(true))
    const before = prior?.grams ?? item.grams
    const done = write(
      `change ${item.name}`,
      async () => {
        const replaced = await setItemGrams(itemId, grams)
        const shown = shownAmount(grams, item.gPerMl)
        showUndo(`Changed ${item.name} to ${gramsText(shown.value)} ${shown.unit}`, async () => {
          await restoreItemGrams(itemId, replaced)
          written.current[itemId] = { grams: before, done: Promise.resolve(true) }
        })
      },
      false,
    )
    written.current[itemId] = { grams, done }
    // Not written: forget it, so the same draft can be tried again.
    void done.then((ok) => {
      if (!ok && written.current[itemId]?.done === done) delete written.current[itemId]
    })
    return done
  }

  /** Before an action that uses the meal as shown: what the preview shows must be what is logged. False when a write failed. */
  const commitDrafts = async (): Promise<boolean> => {
    for (const [itemId, grams] of Object.entries(drafts)) {
      // An explicit action on this meal: not a close, whatever the navigation events last said.
      if (!(await commitGrams(Number(itemId), grams, false))) return false
    }
    return true
  }

  const onRemove = (item: MealItem) =>
    write(`remove ${item.name}`, async () => {
      closing.current = meal?.items.length === 1
      const removed = await removeMealItem(item.id)
      showUndo(removed.meal ? `Deleted ${item.name}` : `Removed ${item.name}`, () => restoreMeal(removed))
      if (removed.meal) closeModal()
    })

  const onDelete = () =>
    write('delete this meal', async () => {
      closing.current = true
      const what = deletedText(last.current, slotLabel)
      const removed = await deleteMeal(mealId)
      showUndo(what, () => restoreMeal(removed))
      closeModal()
    })

  const onLogAgain = () =>
    write('log this meal again', async () => {
      if (!(await commitDrafts())) return
      const newId = await logMealAgain(mealId)
      showUndo(loggedMessage('again'), async () => {
        await deleteMeal(newId)
      })
      closeModal()
    })

  const slot = (meal?.mealSlot ?? '') as Slot
  const slotLabel = SLOTS.find((s) => s.value === slot)?.label ?? 'Meal'
  // Same naming rule as the result screen, so a meal reads the same everywhere.
  const title = mealTitle(meal?.items ?? [], slotLabel)

  return (
    <>
      <SheetActions
        cancel={{
          label: 'Close',
          onPress: () => {
            leaving.current = true
            closeModal()
          },
        }}
      />
      <ScrollScreen contentContainerStyle={styles.content}>
        {meal === undefined ? (
          <View style={styles.center}>
            <ActivityIndicator />
          </View>
        ) : meal === null ? (
          <View style={styles.center}>
            <Text variant="title3" align="center">
              Meal Not Found
            </Text>
            <Text variant="subheadline" tone="secondary" align="center" style={{ marginTop: 4 }}>
              This meal is no longer in your log.
            </Text>
          </View>
        ) : (
          <>
            <View style={[styles.summary, { backgroundColor: theme.bgElevated }]}>
              <MealHeader photoUri={photo} title={title} proteinG={meal.protein_g} kcal={meal.kcal} />
              <Text variant="subheadline" tone="secondary">
                {whenLabel(meal)}
              </Text>
              {portionNote(meal.portionEatenFraction) ? (
                <Text variant="footnote" tone="secondary">
                  {portionNote(meal.portionEatenFraction)}
                </Text>
              ) : null}
              <View style={{ marginTop: 6 }}>
                <MacroChips carbsG={meal.carbs_g} fatG={meal.fat_g} />
              </View>
            </View>

            <AlsoInMeal items={meal.items} />

            {error ? (
              <Notice tone="neutral" style={styles.notice}>
                {error}
              </Notice>
            ) : null}

            <Segmented<Slot>
              options={SLOTS}
              value={slot}
              onChange={(next) => void write('move this meal', () => setMealSlot(mealId, next))}
              accessibilityLabel="Mealtime"
              style={styles.slots}
            />

            <ListSection
              inset={false}
              title={meal.items.length === 1 ? '1 Item' : `${meal.items.length} Items`}
              footer={
                meal.items.every((i) => i.portionSource === 'manual_custom')
                  ? 'Removing the last item deletes the meal.'
                  : 'Change the grams and the calories follow. Removing the last item deletes the meal.'
              }
            >
              {meal.items.map((item) => (
                <ItemRow
                  key={item.id}
                  item={item}
                  trust={trust.get(item.id)}
                  loggedGrams={logged?.items.find((i) => i.id === item.id)?.grams ?? item.grams}
                  leaving={leaving}
                  onDraft={setDraft}
                  onGrams={commitGrams}
                  onRemove={() => void onRemove(item)}
                />
              ))}
            </ListSection>

            <PhotoActions photoUri={meal.photoUri} isMealPhoto={isMealPhoto} totals={meal} beforeShare={commitDrafts} />

            <ListSection inset={false}>
              <ListRow title="Log Again" subtitle="Adds the same meal now" icon="reset" action onPress={() => void onLogAgain()} />
              <ListRow
                title="Save to My Meals"
                subtitle="Keeps it in My Meals for one-tap logging"
                icon="bookmark"
                action
                onPress={() =>
                  void commitDrafts().then((ok) =>
                    ok ? router.push({ pathname: '/save-meal', params: { mealId: String(mealId), name: meal.items[0]?.name ?? title } }) : undefined,
                  )
                }
              />
            </ListSection>

            <View style={styles.done}>
              {/* Done keeps a grams edit still in the field; Close abandons it. */}
              <BigButton
                title="Done"
                area="food"
                onPress={() => {
                  if (finishing.current) return
                  finishing.current = true
                  void commitDrafts()
                    .then((ok) => (ok ? closeModal() : (finishing.current = false)))
                    .catch(() => (finishing.current = false))
                }}
              />
            </View>

            <ListSection inset={false} footer="You can undo a delete for a few seconds.">
              <ListRow title="Delete Meal" destructive onPress={() => void onDelete()} />
            </ListSection>
          </>
        )}
      </ScrollScreen>
      <UndoBar />
    </>
  )
}

function ItemRow({
  item,
  trust,
  loggedGrams,
  leaving,
  onDraft,
  onGrams,
  onRemove,
}: {
  /** As previewed: its numbers follow the grams being typed. */
  item: MealItem
  /** Why it counts as an estimate, if it does. Undefined until loaded. */
  trust: ItemTrust | undefined
  /** What the log holds for this item. */
  loggedGrams: number
  leaving: RefObject<boolean>
  /** The grams being typed, for the preview; null when there is nothing valid to preview. */
  onDraft: (itemId: number, grams: number | null) => void
  /** Resolves false when the write failed. */
  onGrams: (itemId: number, grams: number) => Promise<boolean>
  onRemove: () => void
}) {
  const theme = useTheme()
  const large = useLargeText()
  // Typed calories have no food behind them, so there are no grams to change.
  const typed = item.portionSource === 'manual_custom'
  // A drink row is stored in grams but shown and edited in ml; the field and its rules work on the shown amount.
  const k = item.gPerMl
  const shownLogged = shownAmount(loggedGrams, k).value
  const unit = shownAmount(loggedGrams, k).unit
  const [text, setText] = useState(gramsText(shownLogged))
  const pending = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)

  // The log is the truth: when its value changes (a commit landed, an Undo), the field and the preview follow it.
  const showLogged = useCallback(() => {
    setText(gramsText(shownLogged))
    onDraft(item.id, null)
  }, [shownLogged, item.id, onDraft])
  useEffect(showLogged, [showLogged])
  useEffect(() => () => clearTimeout(pending.current), [])
  // Android: Back hides the keyboard but leaves the field focused, so the edit would never be
  // committed and would be dropped on leaving. Hiding the keyboard counts as leaving the field.
  const input = useRef<TextInput>(null)
  useEffect(() => {
    if (Platform.OS !== 'android') return
    const sub = Keyboard.addListener('keyboardDidHide', () => input.current?.blur())
    return () => sub.remove()
  }, [])

  function onChange(next: string) {
    setText(next)
    const n = gramsEdit(next, shownLogged)
    onDraft(item.id, n == null ? null : gramsFromShown(n, k))
  }

  // Leaving the field is what commits. Empty, zero, unchanged, or the sheet is closing: show the logged value again.
  function onEnd(final: string) {
    const shown = gramsToCommit({ text: final, logged: shownLogged, closing: leaving.current })
    if (shown == null) return showLogged()
    const grams = gramsFromShown(shown, k)
    clearTimeout(pending.current)
    pending.current = setTimeout(() => {
      // Asked again at write time (the sheet may be closing by now, or the draft already written).
      // Not written: put the logged value back so the field never shows a number that is not in the log.
      void onGrams(item.id, grams).then((ok) => (ok ? undefined : showLogged()))
    }, GRAMS_COMMIT_DELAY_MS)
  }

  return (
    <ListItem style={[styles.item, large ? styles.itemLarge : null]}>
      <View style={large ? styles.itemTextLarge : styles.itemText}>
        <Text variant="body">{item.name}</Text>
        <Text variant="footnote" tone={trust?.reason && !typed ? 'uncertain' : 'secondary'} tabular>
          {trustLabel(item, trust)} · {fmt(item.kcal)} kcal · {fmt(item.protein_g)} g protein
        </Text>
        {typed ? null : amountHint(text, shownLogged, unit) ? (
          <Text variant="footnote" weight="600" color={theme.uncertain}>
            {amountHint(text, shownLogged, unit)}
          </Text>
        ) : null}
      </View>
      <View style={styles.itemControls}>
        {typed ? null : (
          <View style={[styles.gramsBox, { backgroundColor: theme.bgSunken }]}>
            <TextInput
              ref={input}
              value={text}
              onChangeText={onChange}
              // Back in the field before the write went out: still editing. And a sheet being typed into is not closing.
              onFocus={() => {
                clearTimeout(pending.current)
                leaving.current = false
              }}
              onEndEditing={(e) => onEnd(e.nativeEvent.text)}
              keyboardType="decimal-pad"
              selectTextOnFocus
              maxLength={6}
              accessibilityLabel={`${item.name}, ${unit === 'ml' ? 'millilitres' : 'grams'}`}
              style={[typeScale.body, styles.gramsInput, { color: theme.text }]}
            />
            <Text variant="body" tone="secondary">
              {unit}
            </Text>
          </View>
        )}
        <Pressable
          onPress={onRemove}
          accessibilityRole="button"
          accessibilityLabel={`Remove ${item.name}`}
          hitSlop={6}
          android_ripple={{ color: theme.border as string, borderless: true }}
          style={({ pressed }) => [styles.remove, Platform.OS === 'ios' && pressed ? styles.pressed : null]}
        >
          <Icon name="trash" size={18} color={theme.textMuted} scaleWithText />
        </Pressable>
      </View>
    </ListItem>
  )
}

/** Fibre, sugar and sodium for the meal. No targets or colours; "+" when some items do not list one. */
function AlsoInMeal({ items }: { items: MealDetail['items'] }) {
  const x = mealExtras(items)
  const rows = [
    { label: 'Fiber', unit: 'g', spokenUnit: 'grams', ...x.fiber_g },
    { label: 'Sugar', unit: 'g', spokenUnit: 'grams', ...x.sugar_g },
    { label: 'Sodium', unit: 'mg', spokenUnit: 'milligrams', ...x.sodium_mg },
  ]
  return (
    <ListSection inset={false} title="Also in This Meal">
      {rows.map((r) => (
        <ListRow
          key={r.label}
          title={r.label}
          value={extraText(r, r.unit, fmt)}
          accessibilityLabel={
            !r.listed
              ? `${r.label}: not listed`
              : `${r.label}: ${r.partial ? 'at least ' : ''}${fmt(r.value)} ${r.spokenUnit}${r.partial ? '. Some items do not list it' : ''}`
          }
        />
      ))}
    </ListSection>
  )
}

const styles = StyleSheet.create({
  content: { paddingHorizontal: 16, paddingTop: 8, paddingBottom: 120 },
  center: { alignItems: 'center', paddingHorizontal: 32, paddingTop: 72 },
  summary: { gap: 4, marginTop: 8, padding: 16, borderRadius: CARD_RADIUS, borderCurve: 'continuous' },
  done: { marginTop: 24 },
  notice: { marginTop: 16 },
  slots: { marginTop: 20 },
  item: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  itemLarge: { flexDirection: 'column', alignItems: 'stretch' },
  itemText: { flex: 1, gap: 2 },
  itemTextLarge: { gap: 2 },
  itemControls: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  gramsBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    minHeight: MIN_TAP_TARGET,
    paddingHorizontal: 10,
    borderRadius: 10,
    borderCurve: 'continuous',
  },
  gramsInput: { minWidth: 48, textAlign: 'right', paddingVertical: 0 },
  remove: { width: MIN_TAP_TARGET, height: MIN_TAP_TARGET, alignItems: 'center', justifyContent: 'center' },
  pressed: { opacity: 0.4 },
})
