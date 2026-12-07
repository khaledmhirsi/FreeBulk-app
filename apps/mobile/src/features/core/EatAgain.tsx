import { router } from 'expo-router'
import { useEffect, useState, useSyncExternalStore } from 'react'
import { AccessibilityInfo, Platform, Pressable, StyleSheet, View } from 'react-native'
import { named } from '../../diagnostics/errors'
import { deleteMeal, logMealAgain, logSavedMeal, type MealSummary } from '../../data/repo'
import { slotFor } from '../../data/date-utils'
import { logSlot, subscribeLogSlot } from '../../data/log-slot'
import { useTheme } from '../../theme/ThemeProvider'
import { CARD_RADIUS } from '../../ui/Card'
import { Icon } from '../../ui/Icon'
import { Text } from '../../ui/Text'
import { showUndo } from '../../ui/UndoBar'
import { useLargeText } from '../../ui/useLargeText'
import { eatAgainLine, undoableIds, type EatAgainSource } from './eat-again-core'
import { slotTitle, type Slot } from './meal-slots-core'
import { SectionTitle } from './SectionTitle'

const IOS = Platform.OS === 'ios'
const fmt = (n: number) => Math.round(n).toLocaleString()
const keyOf = (c: EatAgainSource) => `${c.kind}:${c.id}`
const ERROR_CODE: Record<EatAgainSource['kind'], string> = { saved: 'SAVEDSEC-LOG', same: 'RECENT-RELOG', recent: 'RECENT-LOG' }
const noon = (date: string) => new Date(`${date}T12:00:00`)

type Logged = { slot: Slot; mealIds: number[] }

/**
 * "Eat Again": up to three cards that never move. A tap logs the meal and only the card's second
 * line changes, with an inline Undo. Needs an `<UndoBar />` on the screen for failures.
 */
export function EatAgain({ cards, meals, date, isToday }: { cards: EatAgainSource[]; meals: MealSummary[]; date: string; isToday: boolean }) {
  const theme = useTheme()
  const large = useLargeText()
  const [logged, setLogged] = useState<Record<string, Logged>>({})
  const [busy, setBusy] = useState(false)

  // A new visit or day brings new cards; what was logged on the old ones is not theirs.
  useEffect(() => setLogged({}), [cards])

  // The meal chosen in the Add sheet while it holds, else the clock's: the slot these logs go to.
  const slot = useSyncExternalStore(subscribeLogSlot, logSlot) ?? slotFor(Date.now())
  const dayName = isToday ? null : noon(date).toLocaleDateString([], { weekday: 'long' })

  const log = async (c: EatAgainSource) => {
    if (busy) return
    const live = logged[keyOf(c)]
    if (live && eatAgainLine(c, live, meals, dayName)?.undo) {
      AccessibilityInfo.announceForAccessibility(`Already logged to ${slotTitle(live.slot)}`)
      return
    }
    setBusy(true)
    try {
      const id = c.kind === 'saved' ? await logSavedMeal(c.id) : await logMealAgain(c.id)
      setLogged((p) => {
        const k = keyOf(c)
        return { ...p, [k]: { slot, mealIds: [...(p[k]?.mealIds ?? []), id] } }
      })
      AccessibilityInfo.announceForAccessibility(`Logged ${c.title} to ${slotTitle(slot)}`)
    } catch (e) {
      showUndo(named(ERROR_CODE[c.kind], `Couldn’t log ${c.title}. Nothing was added.`, e))
    } finally {
      setBusy(false)
    }
  }

  const undo = async (c: EatAgainSource) => {
    const live = logged[keyOf(c)]
    if (!live) return
    try {
      for (const id of undoableIds(live, meals)) await deleteMeal(id)
      setLogged(({ [keyOf(c)]: _gone, ...rest }) => rest)
    } catch (e) {
      showUndo(named('EATAGAIN-UNDO', `Couldn’t undo ${c.title}.`, e))
    }
  }

  if (cards.length === 0) return null
  const shown = large ? cards.slice(0, 2) : cards
  return (
    <>
      <SectionTitle
        title={`Eat Again · to ${slotTitle(slot)}${isToday ? '' : ` on ${noon(date).toLocaleDateString([], { weekday: 'short' })}`}`}
        action={{ label: 'See All', onPress: () => router.push('/fast-meals') }}
      />
      <View style={large ? styles.stack : styles.row}>
        {shown.map((c) => {
          const state = logged[keyOf(c)] ?? null
          const line = eatAgainLine(c, state, meals, dayName)
          const text = line?.text ?? c.note
          return (
            <View key={keyOf(c)} style={[styles.card, large ? null : styles.cardFixed, { backgroundColor: theme.bgElevated }]}>
              {/* The tap target fills the card; Undo sits above it as its own button, not inside it. */}
              <Pressable
                disabled={busy}
                onPress={() => void log(c)}
                accessibilityRole="button"
                accessibilityLabel={`Log ${c.title} to ${slotTitle(slot)}. ${text}. ${fmt(c.protein_g)} grams protein`}
                accessibilityState={{ disabled: busy }}
                android_ripple={{ color: theme.border as string, foreground: true }}
                style={({ pressed }) => [StyleSheet.absoluteFill, IOS && pressed ? styles.dim : null]}
              />
              <View pointerEvents="box-none" style={styles.content}>
                <View pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
                  <Text variant="subheadline" weight="600" {...(large ? {} : { numberOfLines: 2 })}>
                    {c.title}
                  </Text>
                </View>
                <View pointerEvents="box-none" style={styles.lineRow}>
                  <View pointerEvents="none" style={styles.grow} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
                    <Text variant="caption1" tone="secondary" {...(large ? {} : { numberOfLines: 2 })}>
                      {text}
                    </Text>
                  </View>
                  {line?.undo ? (
                    <Pressable
                      onPress={() => void undo(c)}
                      hitSlop={14}
                      style={styles.undo}
                      accessibilityRole="button"
                      accessibilityLabel={`Undo ${c.title}`}
                    >
                      <Text variant="caption1" weight="600" tone="tint">
                        Undo
                      </Text>
                    </Pressable>
                  ) : null}
                </View>
                <View pointerEvents="none" style={styles.bottom} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
                  <Text variant="title2" weight="800" rounded tabular color={theme.protein}>
                    {`${fmt(c.protein_g)} g`}
                  </Text>
                  <Icon name="addCircle" size={26} color={theme.nutrition} scaleWithText />
                </View>
              </View>
            </View>
          )
        })}
        {large ? null : Array.from({ length: 3 - shown.length }, (_, i) => <View key={`pad${i}`} style={styles.pad} />)}
      </View>
    </>
  )
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', gap: 10 },
  stack: { gap: 10 },
  card: { borderRadius: CARD_RADIUS - 4, borderCurve: 'continuous', overflow: 'hidden' },
  cardFixed: { flex: 1, minHeight: 150 },
  pad: { flex: 1 },
  content: { flex: 1, padding: 12, gap: 6 },
  lineRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 6, flexGrow: 1 },
  grow: { flexGrow: 1, flexShrink: 1 },
  bottom: { flexDirection: 'row', alignItems: 'flex-end', justifyContent: 'space-between' },
  undo: { minHeight: 44, minWidth: 44, alignItems: 'center', justifyContent: 'center', marginVertical: -12 },
  dim: { opacity: 0.5 },
})
