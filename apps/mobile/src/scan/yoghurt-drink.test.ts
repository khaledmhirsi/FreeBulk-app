import { beforeEach, describe, expect, it } from 'vitest'
import { SEEDED_BASELINES } from '@nutai/confidence'
import { NUTRITION_FTS_SCHEMA, NUTRITION_SCHEMA, type DbAdapter } from '@nutai/db-adapter'
import { openMemoryDb } from '@nutai/db-adapter/node'
import type { PersonalPriors } from '@nutai/gram-engine'
import { makeFoodDb, recomputeAfterEdit, runPipeline, validatePayload } from '@nutai/pipeline'
import { recomputeTotals } from '@nutai/totals'
import { gPerMlOf, shownAmount } from './amount-core'
import { applyPanels } from './panel-core'
import { rowSource } from './review-core'
import { YOGHURT_SCAN_REPLY } from './yoghurt-drink.fixture'

let db: DbAdapter
beforeEach(async () => {
  db = openMemoryDb()
  await db.exec(NUTRITION_SCHEMA)
  await db.exec(NUTRITION_FTS_SCHEMA)
})

const priors: PersonalPriors = { get: () => null, containers: new Map() }
const deps = () => ({ db, priors, baselines: SEEDED_BASELINES, path: 'cloud' as const, now: 1_753_900_000_000 })

describe('the recorded yoghurt drink', () => {
  it('front photo plus table logs 360 ml, about 346 kcal and 32 g protein, from the label', async () => {
    const scan = (await runPipeline(validatePayload(YOGHURT_SCAN_REPLY)!, deps(), makeFoodDb(new Map())))!
    const out = applyPanels(scan, YOGHURT_SCAN_REPLY.items)
    const re = recomputeAfterEdit(out.scan.meal, out.scan.items)
    const row = re.meal.ingredients[0]!
    expect(re.meal.ingredients).toHaveLength(1)
    expect(row.origin).toBe('label_ocr')
    expect(shownAmount(row.grams, gPerMlOf(row.assumptions))).toEqual({ value: expect.closeTo(360, 1), unit: 'ml' })
    const t = recomputeTotals(re.meal)
    expect(t.kcal).toBeCloseTo(346, 0)
    expect(t.protein_g).toBeCloseTo(32, 0)
    expect(rowSource(row).text).toBe('From the label')
    expect(out.printed['item-0']).toMatchObject({ name: 'Protein yoghurt drink', brand: 'Almarai', pack: { amount: 360, unit: 'ml' }, label: 'applied' })
  })
})
