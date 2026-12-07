import { beforeEach, describe, expect, it } from 'vitest'
import { SEEDED_BASELINES } from '@nutai/confidence'
import { AMOUNT_ML } from '@nutai/core-schema'
import { NUTRITION_FTS_SCHEMA, NUTRITION_SCHEMA, type DbAdapter } from '@nutai/db-adapter'
import { openMemoryDb } from '@nutai/db-adapter/node'
import type { PersonalPriors } from '@nutai/gram-engine'
import { makeFoodDb, runPipeline, validatePayload } from '@nutai/pipeline'
import { recomputeTotals } from '@nutai/totals'
import { JUICE_LOOKUP_REPLY, JUICE_SCAN_REPLY } from './juice-carton.fixture'
import { autoApplyIndex, rowWithWebOption, usableWebLookup } from './lookup-core'

let db: DbAdapter
beforeEach(async () => {
  db = openMemoryDb()
  await db.exec(NUTRITION_SCHEMA)
  await db.exec(NUTRITION_FTS_SCHEMA)
})

const priors: PersonalPriors = { get: () => null, containers: new Map() }

describe('the recorded juice carton', () => {
  it('the recorded juice carton logs 200 ml, about 112 kcal and 26 g sugar with no question', async () => {
    const deps = { db, priors, baselines: SEEDED_BASELINES, path: 'cloud' as const, now: 1_753_900_000_000 }
    const payload = validatePayload(JUICE_SCAN_REPLY)!
    const scan = await runPipeline(payload, deps, makeFoodDb(new Map()))
    const row = scan!.meal.ingredients[0]!
    const lookup = usableWebLookup(JUICE_LOOKUP_REPLY)!
    const index = autoApplyIndex(lookup, { amount: 200, unit: 'ml' })
    expect(index).toBe(0)
    const applied = rowWithWebOption(row, lookup.options[index!]!, lookup.source_url)
    const t = recomputeTotals({ ...scan!.meal, ingredients: [applied] })
    const gPerMl = applied.assumptions.find((a) => a.type === AMOUNT_ML)!.gPerMl!
    expect(applied.grams / gPerMl).toBeCloseTo(200)
    expect(t.kcal).toBeCloseTo(112, 0)
    expect(t.sugar_g).toBeCloseTo(26, 0)
    expect(scan!.questions.some((q) => q.question.id === 'gram_disagreement')).toBe(false)
    expect(scan!.questions.filter((q) => q.state === 'highlighted')).toEqual([])
  })

  it('the same carton at 1 L asks how much was drunk', async () => {
    const deps = { db, priors, baselines: SEEDED_BASELINES, path: 'cloud' as const, now: 1_753_900_000_000 }
    const litre = { ...JUICE_SCAN_REPLY, items: [{ ...JUICE_SCAN_REPLY.items[0]!, pack_net_amount: 1000 }] }
    const scan = await runPipeline(validatePayload(litre)!, deps, makeFoodDb(new Map()))
    expect(scan!.questions.filter((q) => q.state === 'highlighted').map((q) => q.question.id)).toEqual(['portion_eaten'])
  })

  const deps = () => ({ db, priors, baselines: SEEDED_BASELINES, path: 'cloud' as const, now: 1_753_900_000_000 })
  const scanOf = async (over: Record<string, unknown>) =>
    (await runPipeline(validatePayload({ ...JUICE_SCAN_REPLY, items: [{ ...JUICE_SCAN_REPLY.items[0]!, ...over }] })!, deps(), makeFoodDb(new Map())))!

  it('lookup failed, unnamed drink: 200 ml at 200 g, calories scaled from the estimate to the pack', async () => {
    const scan = await scanOf({ canonical_food_key: 'orange drink' })
    const row = scan.meal.ingredients[0]!
    expect(row.grams).toBe(200)
    expect(row.assumptions.find((a) => a.type === AMOUNT_ML)!.gPerMl).toBe(1)
    // The model's 115 kcal were at its 250 g estimate; the pack is 200 g.
    expect(recomputeTotals(scan.meal).kcal).toBeCloseTo((115 * 200) / 250)
  })

  it('an option published per 100 g keeps the 208 g pack row and scales by 2.08', async () => {
    const row = (await scanOf({})).meal.ingredients[0]!
    const per100g = { ...JUICE_LOOKUP_REPLY.options[0]!, serving_g: 100, serving_ml: null, pack_unit: 'ml' as const }
    const applied = rowWithWebOption(row, per100g, null)
    expect(applied.grams).toBeCloseTo(208)
    expect((applied.nutrientSnapshot.kcal * applied.grams) / 100).toBeCloseTo(56 * 2.08)
    expect((applied.nutrientSnapshot.sugar_g! * applied.grams) / 100).toBeCloseTo(13 * 2.08)
  })

  it('exact_index -1 is still usable, and with two options nothing auto-applies', () => {
    const lookup = usableWebLookup({ ...JUICE_LOOKUP_REPLY, exact_index: -1 })!
    expect(lookup.exact_index).toBeNull()
    expect(lookup.options).toHaveLength(2)
    expect(autoApplyIndex(lookup, { amount: 200, unit: 'ml' })).toBeNull()
  })
})
