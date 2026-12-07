import { PROVISIONAL_MATCH } from '@nutai/confidence'
import type { ScanResult } from '@nutai/pipeline'
import { namesFood } from './stated-core'

const nameKey = (name: string): string => name.trim().toLowerCase().replace(/\s+/g, ' ')

/**
 * "Your other edits stay put." A Fix sends the reviewed rows to the model as text and runs
 * its reply through the whole pipeline again, which re-estimates every amount and re-matches
 * every food by name. This puts back, on the reply's row of the same name, what the user had
 * decided by hand:
 *
 *   a typed amount, unless the correction states a new one for that food;
 *   a food chosen by hand (a "Did you mean" pick, published numbers applied to the row, an
 *   item added from Search), unless the correction names that food.
 *
 * A row the Fix renamed or dropped gets nothing back: the correction asked for that.
 * `before.items` hold each row as the pipeline first matched it, which is how a hand pick is
 * told from the scan's own match; the result leaves its items untouched for the same reason.
 * `kept` lists the rows whose food was kept, so they are not looked up on the web again.
 */
export function keepEdits(next: ScanResult, before: Pick<ScanResult, 'items' | 'meal'>, note: string): { scan: ScanResult; kept: string[] } {
  const left = [...before.meal.ingredients]
  const kept: string[] = []
  const ingredients = next.meal.ingredients.map((row) => {
    const at = left.findIndex((p) => nameKey(p.displayName) === nameKey(row.displayName))
    const prev = at < 0 ? undefined : left.splice(at, 1)[0]
    if (!prev) return row
    let out = row
    // A correction that names this food with a number ("3 eggs", "a 330 ml can") states a new amount, whatever pathway the reply gives it.
    const stated = namesFood(prev.displayName, note) && /\d/.test(note)
    if (prev.gramPathway === 'user_edited' && row.gramPathway !== 'user_edited' && !stated) out = { ...out, grams: prev.grams, gramPathway: 'user_edited' }

    const resolved = before.items.find((i) => i.row.id === prev.id)?.row
    const fromPhoto = prev.origin === 'label_ocr' || prev.origin === 'barcode' || prev.origin === 'assumption_filler'
    const chosen = !fromPhoto && (!resolved || prev.sourceFoodId !== resolved.sourceFoodId || prev.origin === 'web_lookup')
    if (chosen && row.origin !== 'label_ocr' && !namesFood(prev.displayName, note)) {
      const { sourceUrl: _matched, ...rest } = out
      out = {
        ...rest,
        sourceFoodId: prev.sourceFoodId,
        nutrientSnapshot: prev.nutrientSnapshot,
        origin: prev.origin,
        isEstimate: prev.isEstimate,
        bandHalfPct: prev.bandHalfPct,
        ...(prev.sourceUrl != null ? { sourceUrl: prev.sourceUrl } : {}),
        assumptions: out.assumptions.map((a) => (a.type === PROVISIONAL_MATCH ? { ...a, userConfirmed: true } : a)),
      }
      kept.push(row.id)
    }
    return out
  })
  return { scan: { ...next, meal: { ...next.meal, ingredients } }, kept }
}
