import type { IngredientRow } from '@nutai/core-schema'
import type { ScanQuestion } from '@nutai/pipeline'
import { QUESTION_BANK } from '@nutai/repair'
import { needsAmount, needsPick } from './describe-core'

export function domainOf(url: string): string {
  const m = url.match(/^https?:\/\/(?:www\.)?([^/]+)/i)
  return m?.[1] ?? url
}

type SourceRow = Pick<IngredientRow, 'origin' | 'sourceUrl' | 'isEstimate' | 'sourceFoodId' | 'gramPathway'>

export interface RowSource {
  text: string
  tone: 'secondary' | 'uncertain'
  icon: 'link' | 'help' | 'sparkles' | 'verified'
}

/** Where a row's numbers came from, and (when printed on the pack) where its amount did. */
export function rowSource(row: SourceRow): RowSource {
  const pack = row.gramPathway === 'packaged_exact' && row.origin !== 'label_ocr' && row.origin !== 'barcode'
  const say = (text: string) => (pack ? `From the pack · ${text}` : text)

  if (row.origin === 'web_lookup' && row.sourceUrl) {
    return { text: say(pack ? domainOf(row.sourceUrl) : `From ${domainOf(row.sourceUrl)}`), tone: 'secondary', icon: 'link' }
  }
  if (needsPick(row)) return { text: 'Not matched yet: nothing counted', tone: 'uncertain', icon: 'help' }
  if (row.isEstimate) return { text: say('AI estimate'), tone: 'uncertain', icon: 'sparkles' }
  const label =
    row.origin === 'barcode'
      ? 'Barcode match'
      : row.origin === 'label_ocr'
        ? 'From the label'
        : row.origin === 'manual_custom'
          ? 'Your own food'
          : row.origin === 'assumption_filler'
            ? 'Added from your answer'
            : 'USDA database'
  return { text: say(label), tone: 'secondary', icon: 'verified' }
}

export type ReviewAction = 'save-meal' | 'fix' | 'edit-text' | 'share' | 'save-photo'

/** Everything on the review screen except Log It, in menu order. A blocked meal has nothing to save. */
export function reviewMenuActions(i: {
  fixable: boolean
  described: boolean
  blocked: boolean
  templateSaved: boolean
  share: boolean
  savePhoto: boolean
}): Array<{ id: ReviewAction; label: string }> {
  const out: Array<{ id: ReviewAction; label: string }> = []
  if (!i.blocked) out.push({ id: 'save-meal', label: i.templateSaved ? 'Saved' : 'Save Meal' })
  if (i.fixable) out.push({ id: 'fix', label: 'Fix' })
  else if (i.described) out.push({ id: 'edit-text', label: 'Edit Text' })
  if (i.share) out.push({ id: 'share', label: 'Share' })
  if (i.savePhoto) out.push({ id: 'save-photo', label: 'Save to Photos' })
  return out
}

/** A lone row opens with its editor; in a longer meal only a row still missing its amount or its food does. */
export function rowStartsExpanded(
  row: Pick<IngredientRow, 'grams' | 'assumptions' | 'sourceFoodId' | 'origin'>,
  rowCount: number,
): boolean {
  return rowCount === 1 || needsAmount(row) || needsPick(row)
}

/** The "likely between" range chip for one row. A row with no food or no amount has no calories to put a range on. */
export function rowShowsRange(row: Pick<IngredientRow, 'grams' | 'assumptions' | 'sourceFoodId' | 'origin'>): boolean {
  return !needsPick(row) && !needsAmount(row)
}

/** A lone row's editor sits directly under the totals card, so its amount is on the first screen. */
export function editorLeads(rowCount: number): boolean {
  return rowCount === 1
}

const PORTION = QUESTION_BANK.find((q) => q.id === 'portion_eaten')!

/** The Assumptions line for "how much of it": always the fraction the meal is logged at, never a stale "all of it". */
export function portionLine(fraction: number): string {
  if (fraction >= 1) return PORTION.defaultDisclosure
  const answer = PORTION.options.find((o) => Number(o.value) === fraction)
  return answer ? `Logging ${answer.label.toLowerCase()} of it` : `Logging ${Math.round(fraction * 100)}% of it`
}

/**
 * Which "how much of it" chip is lit: the fraction in force, not what was last tapped on this
 * screen, so a fraction kept through a Fix shows. "All of it" is the default, lit once answered.
 */
export function portionChipChosen(value: string, fraction: number, answered: boolean): boolean {
  return Number(value) === fraction && (answered || fraction !== 1)
}

/** A meal logged at less than all of it always carries the question that says so and can change it. */
export function withPortionQuestion(questions: ScanQuestion[], fraction: number): ScanQuestion[] {
  if (fraction >= 1 || questions.some((q) => q.question.id === PORTION.id)) return questions
  return [...questions, { question: PORTION, text: PORTION.text, expectedValue: 0, state: 'pre_answered', appliedDefault: PORTION.silentDefault, disclosure: PORTION.defaultDisclosure }]
}
