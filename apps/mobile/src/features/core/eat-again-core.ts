import type { IngredientRow } from '@nutai/core-schema'
import type { SavedMealRecord } from '../../data/saved-meals-core'
import { mealTitle, rowTotals } from '@nutai/totals'
import type { MealSummary } from '../../data/repo'
import { isOpenDraft } from '../../scan/scan-seq-core'
import { sumMacros } from '../coach/fast-meals'
import { slotOf, slotTitle, type Slot } from './meal-slots-core'

/** One meal Eat Again can log in a tap: a saved meal (by its saved id) or a meal eaten lately (by its meal id). */
export interface EatAgainSource {
  kind: 'saved' | 'same' | 'recent'
  id: number
  title: string
  /** The title the logged meal will carry: the recent's title, the saved meal's mealTitle of its rows, Same as Yesterday's items. */
  matchTitle: string
  protein_g: number
  kcal: number
  /** Small caption: "Saved", "Yesterday", "3 times lately". */
  note: string
}

/** A saved meal as a card; none when it has no rows or its stored rows don't parse or don't add up (a bad row must not take down Food). */
export function savedCard(m: SavedMealRecord): EatAgainSource[] {
  try {
    const rows = JSON.parse(m.itemsJson) as IngredientRow[]
    if (!Array.isArray(rows) || rows.length === 0) return []
    const { protein_g, kcal } = sumMacros(rows)
    return [{ kind: 'saved', id: m.id, title: m.name, matchTitle: mealTitle(rows.map((r) => ({ name: r.displayName, kcal: rowTotals(r).kcal }))), protein_g, kcal, note: 'Saved' }]
  } catch {
    return []
  }
}

const MAX = 10
/** Recents kept when they lead and saved meals would otherwise push them out. */
const MIN_RECENT = 3
const norm = (t: string) => t.trim().toLowerCase()

/** Drops a card whose title an earlier card (or `taken`) already has. */
function unique(cards: EatAgainSource[], taken: Set<string>): EatAgainSource[] {
  return cards.filter((c) => {
    const t = norm(c.title)
    if (taken.has(t)) return false
    taken.add(t)
    return true
  })
}

/**
 * Saved meals always show; the pin only decides whether they lead. A recent with a saved
 * meal's title is dropped (the saved name wins), and when recents lead they leave room for saved.
 */
export function eatAgainCards(saved: EatAgainSource[], recent: EatAgainSource[], savedFirst: boolean): EatAgainSource[] {
  const taken = new Set<string>()
  const s = unique(saved, taken)
  const r = unique(recent, taken)
  if (savedFirst) return [...s, ...r].slice(0, MAX)
  return [...r.slice(0, Math.max(MIN_RECENT, MAX - s.length)), ...s].slice(0, MAX)
}

/** Up to `max` cards; "Same as Yesterday" second when present. */
export function eatAgainRow(saved: EatAgainSource[], recent: EatAgainSource[], same: EatAgainSource | null, savedFirst: boolean, max = 3): EatAgainSource[] {
  const cards = eatAgainCards(saved, recent, savedFirst)
  if (!same) return cards.slice(0, max)
  return [...cards.slice(0, 1), same, ...cards.slice(1)].slice(0, max)
}

/** The logged meals Undo may delete: those still in the logged slot. A meal the day read does not list yet counts as still there; one that moved is left alone. */
export function undoableIds(logged: { slot: Slot; mealIds: number[] }, dayMeals: MealSummary[]): number[] {
  return logged.mealIds.filter((id) => {
    const m = dayMeals.find((d) => d.id === id)
    return !m || slotOf(m) === logged.slot
  })
}

/** A card's second line: where it was just logged (with Undo while it is still there), where it now sits, or where the same meal already is. */
export function eatAgainLine(
  card: EatAgainSource,
  logged: { slot: Slot; mealIds: number[] } | null,
  dayMeals: MealSummary[],
  dayName: string | null,
): { text: string; undo: boolean } | null {
  if (logged) {
    if (undoableIds(logged, dayMeals).length > 0) return { text: `Logged to ${slotTitle(logged.slot)}${dayName ? `, ${dayName}` : ''}`, undo: true }
    const moved = dayMeals.find((m) => logged.mealIds.includes(m.id))
    if (moved) return { text: `In ${slotTitle(slotOf(moved))}`, undo: false }
  }
  const want = norm(card.matchTitle)
  const match = dayMeals.find((m) => !isOpenDraft(m.analysisStatus) && m.title != null && norm(m.title) === want)
  if (match) return { text: `In ${slotTitle(slotOf(match))}`, undo: false }
  return card.kind === 'same' ? { text: card.note, undo: false } : null
}
