import type { TodaySnapshot, WidgetBlock } from './snapshot-core'

/**
 * What the Android Today widget draws, decided from a snapshot. Mirrors the
 * iOS systemMedium layout (widgets/TodayWidget.tsx): two blocks in the saved
 * Today emphasis order, the carbs/fat line, "+N pending", and the coach line.
 * Before a goal exists it shows the same setup sentence as iOS, never zeros.
 * ZERO React Native imports, so it runs under Node in tests.
 */
export type AndroidTodayView =
  | { kind: 'message'; text: string }
  | {
      kind: 'today'
      first: { block: WidgetBlock; tone: 'protein' | 'nutrition' }
      second: { block: WidgetBlock; tone: 'protein' | 'nutrition' }
      macros: string
      pending: string | null
      next: string
    }

/** `null` means the snapshot could not be read (no database yet, say): say nothing about targets. */
export function androidTodayView(s: TodaySnapshot | null): AndroidTodayView {
  if (!s) return { kind: 'message', text: 'Open FreeBulk to see today' }
  if (!s.proteinBlock || !s.kcalBlock) return { kind: 'message', text: 'Set up FreeBulk to see your protein target' }
  const protein = { block: s.proteinBlock, tone: 'protein' as const }
  const kcal = { block: s.kcalBlock, tone: 'nutrition' as const }
  const macro = (label: string, m: { eaten_g: number; target_g: number } | null) => (m ? `${label} ${m.eaten_g}/${m.target_g} g` : '')
  return {
    kind: 'today',
    first: s.hero === 'calories' ? kcal : protein,
    second: s.hero === 'calories' ? protein : kcal,
    macros: [macro('Carbs', s.carbs), macro('Fat', s.fat)].filter(Boolean).join(' · '),
    pending: s.pendingCount > 0 ? `+${s.pendingCount} pending` : null,
    next: s.next,
  }
}
