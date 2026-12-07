import type { IngredientRow } from '@nutai/core-schema'
import type { ResolvedItem, ScanResult } from '@nutai/pipeline'
import { readLabel } from './label-core'
import { nearOneServing, type PackAmount } from './lookup-core'

/**
 * Rules for a nutrition table printed on a pack and read in the same scan, with no React Native
 * imports, tested under Node. Reply items arrive unvalidated, so every field is read defensively.
 */
export type LabelNote = 'applied' | 'unreadable' | 'reading'

/** What the photos printed about one row. Keyed by row id on the ready phase. */
export interface PrintedFacts {
  name: string
  brand: string | null
  pack: PackAmount | null
  label: LabelNote | null
  /** Identifies the applied panel, so the same table is never used for a second row. */
  panelKey?: string
}

const obj = (v: unknown): Record<string, unknown> | null => (v != null && typeof v === 'object' ? (v as Record<string, unknown>) : null)
const text = (v: unknown): string | null => (typeof v === 'string' && v.trim() !== '' ? v.trim() : null)

export function panelKey(panel: unknown): string | null {
  const p = obj(panel)
  const per = obj(p?.per_serving)
  if (!p || !per) return null
  return JSON.stringify([p.serving_g ?? null, p.serving_ml ?? null, per.calories_kcal, per.protein_g, per.carbs_g, per.fat_g])
}

/** Words two different products often share, so they never tie a panel to an item. */
const COMMON = new Set(['with', 'and', 'the', 'for', 'from'])
const words = (v: unknown): string[] =>
  typeof v === 'string' ? v.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((w) => w.length >= 3 && !COMMON.has(w)) : []

export function panelNamesItem(panel: unknown, item: { name?: unknown; brand?: unknown }): boolean {
  const mine = new Set(words(obj(panel)?.product_name))
  return [...words(item.name), ...words(item.brand)].some((w) => mine.has(w))
}

function packOf(item: Record<string, unknown>): PackAmount | null {
  const amount = item.pack_net_amount
  const unit = typeof item.pack_net_unit === 'string' ? item.pack_net_unit.toLowerCase() : null
  return typeof amount === 'number' && amount > 0 && (unit === 'g' || unit === 'ml') ? { amount, unit } : null
}

/**
 * The row read off a label replaces its namesake; its extra rows (`<id>-oil`) and questions go. The caller recomputes.
 * An amount the user stated stays: only the numbers come from the label. So does a scanned estimate
 * when the label's amount is one serving and the scan saw far more or less than that (a 300 g bowl
 * beside a per-30 g panel): the rule web options follow. That amount is still an estimate, so it keeps its range.
 */
export function withLabelRow(scan: ScanResult, read: IngredientRow, amountIsServing: boolean): ScanResult {
  const rowId = read.id
  const prev = scan.meal.ingredients.find((r) => r.id === rowId)
  const typed = prev?.gramPathway === 'user_edited'
  const scannedFar = !!prev && amountIsServing && prev.gramPathway !== 'packaged_exact' && prev.grams > 0 && !nearOneServing(prev.grams, read.grams)
  const row: IngredientRow =
    prev && (typed || scannedFar)
      ? { ...read, grams: prev.grams, gramPathway: prev.gramPathway, assumptions: prev.assumptions, ...(typed ? {} : { bandHalfPct: prev.bandHalfPct }) }
      : read
  const extra = (id: string) => id.startsWith(`${rowId}-`)
  const swap = (r: ResolvedItem): ResolvedItem => ({ row, band: r.band, resolution: 'barcode', gramPathway: row.gramPathway })
  const ingredients = scan.meal.ingredients.filter((r) => !extra(r.id)).map((r) => (r.id === rowId ? row : r))
  return {
    ...scan,
    meal: { ...scan.meal, ingredients },
    items: scan.items.filter((r) => !extra(r.row.id)).map((r) => (r.row.id === rowId ? swap(r) : r)),
    // The row's own questions go. The meal-wide one ("how much of it", tied to no row) goes too when this is the only row.
    questions: scan.questions.filter((q) => (q.rowId == null ? ingredients.length > 1 : q.rowId !== rowId)),
  }
}

/** Whether the text the phone read off the photos looks like a nutrition table. */
export function looksLikeNutritionText(lines: readonly string[]): boolean {
  return lines.some((l) => /\b(kcal|calories|nutrition)\b|\bper\s*100/i.test(l))
}

/**
 * Row item-N is reply item N. The caller runs recomputeAfterEdit on the result. A one-item reply with no panel
 * while the phone read a table is 'unreadable', so the review offers a label photo instead of saying nothing.
 */
export function applyPanels(
  scan: ScanResult,
  rawItems: readonly unknown[],
  deviceText: readonly string[] = [],
): { scan: ScanResult; printed: Record<string, PrintedFacts> } {
  let out = scan
  const printed: Record<string, PrintedFacts> = {}
  const used = new Set<string>()
  rawItems.forEach((raw, i) => {
    const rowId = `item-${i}`
    const resolved = out.items.find((r) => r.row.id === rowId)
    if (!resolved) return
    const item = obj(raw) ?? {}
    const facts: PrintedFacts = { name: text(item.name) ?? '', brand: text(item.brand), pack: packOf(item), label: null }
    printed[rowId] = facts
    const panel = item.printed_panel
    if (panel == null) return
    const key = panelKey(panel)
    facts.label = 'unreadable'
    if (key == null || used.has(key) || !(rawItems.length === 1 || panelNamesItem(panel, item))) return
    const read = readLabel(panel, rowId, { pack: facts.pack, name: facts.name || null })
    if (!read.ok) return
    used.add(key)
    out = withLabelRow(out, read.row, read.amountIsServing)
    facts.label = 'applied'
    facts.panelKey = key
    facts.pack = read.pack
  })
  const sole = printed['item-0']
  if (rawItems.length === 1 && sole?.label === null && looksLikeNutritionText(deviceText)) sole.label = 'unreadable'
  return { scan: out, printed }
}

/** The panel the model put on the reply item that names the target; never one on another product. */
export function pickPanelFor(
  rawItems: readonly unknown[],
  target: { name: string; brand: string | null },
  opts: { soleItem: boolean; usedKeys: ReadonlySet<string> },
): unknown | null {
  const seen = new Set<string>()
  const candidates: Record<string, unknown>[] = []
  for (const raw of rawItems) {
    const item = obj(raw)
    const key = panelKey(item?.printed_panel)
    if (!item || key == null || opts.usedKeys.has(key) || seen.has(key)) continue
    seen.add(key)
    candidates.push(item)
  }
  if (opts.soleItem) return candidates[0]?.printed_panel ?? null
  const mine = new Set([...words(target.name), ...words(target.brand)])
  const named = candidates.filter((item) => [...words(item.name), ...words(item.brand)].some((w) => mine.has(w)))
  return named.length === 1 ? named[0]!.printed_panel : null
}

export function offersLabelPhoto(row: Pick<IngredientRow, 'id' | 'origin'>, facts: PrintedFacts | undefined): boolean {
  return /^item-\d+$/.test(row.id) && row.origin !== 'label_ocr' && row.origin !== 'barcode' && !!facts && (facts.label === 'unreadable' || !!facts.brand || !!facts.pack)
}
