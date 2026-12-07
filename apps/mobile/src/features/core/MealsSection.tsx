import { router } from 'expo-router'
import { ActivityIndicator, Alert, Platform, Pressable, StyleSheet, View } from 'react-native'
import { deleteMeal, restoreMeal, setMealSlot, slotFor, type MealSummary } from '../../data/repo'
import { resolvePhoto } from '../../scan/capture'
import { confirmDiscardScan } from '../../scan/confirm-discard'
import { showFailedScan } from '../../scan/orchestrator'
import { draftRow, interruptedScan, isOpenDraft } from '../../scan/scan-seq-core'
import { getPhase, useScan } from '../../scan/store'
import { useTheme } from '../../theme/ThemeProvider'
import { layout } from '../../theme/tokens'
import { openAddMenu } from '../../ui/add-sheet-control'
import { CARD_RADIUS } from '../../ui/Card'
import { Icon, type IconName } from '../../ui/Icon'
import { openMealActions } from '../../ui/MealActions'
import { Text } from '../../ui/Text'
import { showUndo } from '../../ui/UndoBar'
import { useLargeText } from '../../ui/useLargeText'
import { addLabel, groupBySlot, slotOf, slotTitle, type Slot, type SlotGroup } from './meal-slots-core'
import { SectionTitle } from './SectionTitle'

const IOS = Platform.OS === 'ios'
const fmt = (n: number) => Math.round(n).toLocaleString()
const time = (ms: number) => new Date(ms).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })

/** "Greek yogurt +2": the meal's title, short enough for one row. */
function what(m: MealSummary): string {
  if (!m.title) return `${m.itemCount} ${m.itemCount === 1 ? 'item' : 'items'}`
  const [, name = m.title, more = ''] = m.title.match(/^(.*?)( \+\d+)?$/) ?? []
  return `${name.length > 30 ? `${name.slice(0, 29).trimEnd()}…` : name}${more}`
}

/** The photo of a scan that is not logged, where its file is now: the stored path can point into the container iOS replaced on an update. */
const draftPhoto = (m: MealSummary): string | null => (isOpenDraft(m.analysisStatus) ? (resolvePhoto(m.photoUri) ?? m.photoUri) : null)

/** A logged meal opens its detail screen; a scan that is not logged goes back to the scan flow. */
function onMealPress(m: MealSummary) {
  const photoUri = draftPhoto(m)
  const now = getPhase()
  const draft = draftRow(now, photoUri, m.analysisStatus)
  if (draft == null) return void router.push({ pathname: '/meal', params: { id: String(m.id) } })
  // Running, or done and not logged: reopen that scan, never pay for a second.
  // Not finished: the failed screen, where Try Again is the user's own tap. A failure
  // still in memory for this photo says more than the stored status can.
  if (draft === 'not-finished' && !(now.kind === 'failed' && now.photoUri === photoUri)) showFailedScan(interruptedScan(photoUri, m.analysisStatus))
  router.push('/result')
}

/** Long press: move or delete a logged meal (both with Undo), or discard a scan that is not logged, without opening it. */
function onMealLongPress(m: MealSummary, title: string) {
  if (isOpenDraft(m.analysisStatus)) {
    const photoUri = draftPhoto(m)
    if (photoUri) confirmDiscardScan(photoUri)
    return
  }
  const name = m.itemCount === 1 && m.title ? what(m) : `${title}, ${m.itemCount} items`
  const from = slotOf(m)
  openMealActions(
    { id: m.id, name, slot: from },
    {
      move: (to) =>
        void setMealSlot(m.id, to).then(
          () => showUndo(`Moved to ${slotTitle(to)}`, () => setMealSlot(m.id, from)),
          () => Alert.alert('Couldn’t Move This Meal', 'Nothing was changed. Try again.'),
        ),
      remove: () =>
        void deleteMeal(m.id).then(
          (removed) => showUndo(`Deleted ${name}`, () => restoreMeal(removed)),
          () => Alert.alert('Couldn’t Delete This Meal', 'Nothing was changed. Try again.'),
        ),
    },
  )
}


const SLOT_ICON: Record<Slot, IconName> = { breakfast: 'sunrise', lunch: 'sun', dinner: 'moon', snack: 'apple' }

/**
 * The day's meals as one vertical card: Breakfast to Snacks as sections under hairlines, every
 * meal shown, so the page scrolls one way and logging never moves the list sideways.
 * Tap a meal to open it; long press to move or delete it.
 */
export function MealsSection({ meals, isToday }: { meals: MealSummary[]; isToday: boolean }) {
  const theme = useTheme()
  const large = useLargeText()
  // The spinner follows the scan in memory, not the stored status (see draftRow).
  const phase = useScan()
  const nowSlot = slotFor(Date.now())

  const section = (g: SlotGroup, i: number) => {
    const title = slotTitle(g.slot)
    const now = isToday && g.slot === nowSlot
    const logged = g.meals.some((m) => !isOpenDraft(m.analysisStatus))
    const empty = g.meals.length === 0
    const add = (
      <Text variant="subheadline" weight="600" tone="tint">
        {addLabel(g.slot, empty)}
      </Text>
    )
    const info = (
      <View
        style={[styles.info, large && styles.infoLarge]}
        // On an empty slot the whole row is one button, which says it all.
        accessible={!empty}
        accessibilityRole={empty ? 'none' : 'header'}
        accessibilityLabel={`${title}${now ? ', now' : ''}${logged ? `, ${fmt(g.protein_g)} grams protein, ${fmt(g.calories)} kilocalories` : ', nothing logged'}`}
      >
        <View style={[styles.circle, { backgroundColor: theme.nutrition }]}>
          <Icon name={SLOT_ICON[g.slot]} size={15} color={theme.onTint} weight="semibold" />
        </View>
        <Text variant="subheadline" weight="600">
          {title}
        </Text>
        {now ? (
          <View style={[styles.pill, { backgroundColor: theme.bgSunken }]}>
            <Text variant="caption1" weight="600" tone="secondary">
              Now
            </Text>
          </View>
        ) : null}
        <View style={styles.grow} />
        {logged ? (
          <Text variant="footnote" rounded tabular tone="secondary">
            {`${fmt(g.calories)} kcal · ${fmt(g.protein_g)} g`}
          </Text>
        ) : null}
      </View>
    )
    return (
      <View key={g.slot} style={[styles.section, i > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: theme.border }]}>
        {empty ? (
          <Pressable
            onPress={() => openAddMenu(g.slot)}
            // The section's padding is part of the target: at least 44 pt tall.
            hitSlop={{ top: 10, bottom: 10 }}
            android_ripple={{ color: theme.border as string }}
            style={({ pressed }) => [styles.head, large && styles.headWrap, IOS && pressed ? styles.dim : null]}
            accessibilityRole="button"
            accessibilityLabel={`${addLabel(g.slot, true)}${now ? ', now' : ''}`}
          >
            {info}
            {add}
          </Pressable>
        ) : (
          <View style={[styles.head, large && styles.headWrap]}>
            {info}
            {/* Outside the header: an accessible parent would swallow the button for VoiceOver. */}
            <Pressable onPress={() => openAddMenu(g.slot)} style={styles.add} accessibilityRole="button" accessibilityLabel={`Add to ${title}`} hitSlop={8}>
              {add}
            </Pressable>
          </View>
        )}
        {g.meals.map((m) => (
          <MealLine key={m.id} m={m} slotTitle={title} phase={phase} large={large} />
        ))}
      </View>
    )
  }

  return (
    <>
      <SectionTitle title="Meals" />
      <View style={[styles.card, { backgroundColor: theme.bgElevated }]}>{groupBySlot(meals).map(section)}</View>
    </>
  )
}

const ROW_H = 36
const CIRCLE = 28

function MealLine({ m, slotTitle, phase, large }: { m: MealSummary; slotTitle: string; phase: ReturnType<typeof useScan>; large: boolean }) {
  const theme = useTheme()
  const draft = draftRow(phase, draftPhoto(m), m.analysisStatus)
  const name = draft === 'running' ? 'Analysing…' : draft === 'review' ? 'Ready to review' : draft === 'not-finished' ? 'Not finished' : what(m)
  const tappable = !(draft && m.analysisStatus !== 'failed' && !m.photoUri)
  return (
    <Pressable
      disabled={!tappable}
      onPress={() => onMealPress(m)}
      onLongPress={() => onMealLongPress(m, slotTitle)}
      android_ripple={{ color: theme.border as string }}
      style={({ pressed }) => [styles.line, IOS && pressed ? styles.dim : null]}
      accessibilityRole="button"
      accessibilityLabel={`${name}, ${time(m.loggedAt)}${draft ? ', not counted yet' : `, ${fmt(m.protein_g)} grams protein, ${fmt(m.calories)} kilocalories`}`}
      accessibilityHint={draft ? 'Opens the scan. Long press to discard.' : 'Opens the meal to edit, log again or delete. Long press to move or delete.'}
    >
      <Text variant="subheadline" numberOfLines={large ? undefined : 1} style={styles.grow} color={draft ? theme.uncertain : undefined}>
        {name}
      </Text>
      {draft === 'running' ? (
        <ActivityIndicator size="small" />
      ) : draft === 'not-finished' ? (
        <Text variant="footnote" weight="600" color={theme.uncertain}>
          Try Again
        </Text>
      ) : draft ? (
        <Icon name="chevron" size={13} color={theme.textFaint} weight="semibold" />
      ) : (
        <Text variant="subheadline" rounded tabular weight="600" color={theme.protein}>
          {`${fmt(m.protein_g)} g`}
        </Text>
      )}
    </Pressable>
  )
}

const styles = StyleSheet.create({
  card: { borderRadius: CARD_RADIUS, borderCurve: 'continuous', overflow: 'hidden' },
  section: { paddingHorizontal: layout.cardPadding, paddingVertical: 10 },
  info: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 8 },
  infoLarge: { flexWrap: 'wrap', flexBasis: '100%' },
  head: { flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: ROW_H },
  headWrap: { flexWrap: 'wrap' },
  circle: { width: CIRCLE, height: CIRCLE, borderRadius: CIRCLE / 2, alignItems: 'center', justifyContent: 'center' },
  pill: { paddingHorizontal: 8, paddingVertical: 2, borderRadius: 10 },
  grow: { flex: 1, flexShrink: 1 },
  // With the hitSlop, at least 44 pt each way.
  add: { minHeight: ROW_H, minWidth: ROW_H, alignItems: 'flex-end', justifyContent: 'center' },
  line: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: ROW_H },
  dim: { opacity: 0.5 },
})
