/**
 * The golden set: meals photographed, then weighed on a kitchen scale.
 *
 * Lives in `eval/data/golden/` (gitignored — your plates, your kitchen):
 *
 *   eval/data/golden/manifest.json
 *   eval/data/golden/photos/<file>.jpg
 *
 * Truth must be independent of the engine being scored. Weigh every component,
 * and take its kcal from the package label or a USDA FoodData Central lookup you
 * did by hand — never from FreeBulk's own resolver, which would be circular.
 */

export const STRATA = [
  'A_single_whole_food',
  'B_packaged_labeled',
  'C_simple_cooked',
  'D_mixed_composite',
  'E_hidden_fat',
  'F_liquid_beverage',
  'G_cuisine_diverse',
  'H_test_retest',
] as const

export type Stratum = (typeof STRATA)[number]

export interface GoldenComponent {
  name: string
  grams: number
  kcal: number
  /** Where the kcal came from: "label", "FDC 171477", … */
  source: string
}

export interface GoldenDish {
  id: string
  stratum: Stratum
  /** Relative to eval/data/golden/. */
  photo: string
  components: GoldenComponent[]
  notes?: string
}

export interface GoldenManifest {
  dishes: GoldenDish[]
}

export interface GoldenIssue {
  dishId: string
  problem: string
}

/** Every reason a dish would make the measurement dishonest. An empty list means usable. */
export function validateManifest(raw: unknown): { manifest: GoldenManifest | null; issues: GoldenIssue[] } {
  const issues: GoldenIssue[] = []
  if (!raw || typeof raw !== 'object' || !Array.isArray((raw as GoldenManifest).dishes)) {
    return { manifest: null, issues: [{ dishId: '*', problem: 'manifest must be { "dishes": [...] }' }] }
  }
  const dishes = (raw as GoldenManifest).dishes
  const seen = new Set<string>()
  for (const d of dishes) {
    const id = typeof d?.id === 'string' && d.id ? d.id : '(missing id)'
    if (seen.has(id)) issues.push({ dishId: id, problem: 'duplicate id' })
    seen.add(id)
    if (!STRATA.includes(d?.stratum)) issues.push({ dishId: id, problem: `stratum must be one of ${STRATA.join(', ')}` })
    if (typeof d?.photo !== 'string' || !d.photo) issues.push({ dishId: id, problem: 'photo path missing' })
    if (!Array.isArray(d?.components) || d.components.length === 0) {
      issues.push({ dishId: id, problem: 'at least one weighed component required' })
      continue
    }
    for (const c of d.components) {
      if (!(c?.grams > 0)) issues.push({ dishId: id, problem: `component "${c?.name}" needs grams > 0` })
      if (!(c?.kcal >= 0)) issues.push({ dishId: id, problem: `component "${c?.name}" needs kcal >= 0` })
      if (typeof c?.source !== 'string' || !c.source) {
        issues.push({ dishId: id, problem: `component "${c?.name}" needs a kcal source (label / FDC id)` })
      }
    }
  }
  return { manifest: issues.length ? null : (raw as GoldenManifest), issues }
}

export function dishTruth(d: GoldenDish): { actualKcal: number; actualGrams: number } {
  return {
    actualKcal: d.components.reduce((a, c) => a + c.kcal, 0),
    actualGrams: d.components.reduce((a, c) => a + c.grams, 0),
  }
}

/** Minimum dishes in a stratum before its number may be called "measured". */
export const MIN_N_FOR_MEASURED = 5
