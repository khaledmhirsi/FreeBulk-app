import { beforeEach, describe, expect, it } from 'vitest'
import { SEEDED_BASELINES } from '@nutai/confidence'
import { NUTRITION_FTS_SCHEMA, NUTRITION_SCHEMA, type DbAdapter } from '@nutai/db-adapter'
import { openMemoryDb } from '@nutai/db-adapter/node'
import type { PersonalPriors } from '@nutai/gram-engine'
import { makeFoodDb, runPipeline, validatePayload, type ScanResult } from '@nutai/pipeline'
import { applyPanels, looksLikeNutritionText, offersLabelPhoto, panelKey, panelNamesItem, pickPanelFor, type PrintedFacts } from './panel-core'
import { readLabel } from './label-core'
import { YOGHURT_SCAN_REPLY } from './yoghurt-drink.fixture'

let db: DbAdapter
beforeEach(async () => {
  db = openMemoryDb()
  await db.exec(NUTRITION_SCHEMA)
  await db.exec(NUTRITION_FTS_SCHEMA)
})

const priors: PersonalPriors = { get: () => null, containers: new Map() }
const deps = () => ({ db, priors, baselines: SEEDED_BASELINES, path: 'cloud' as const, now: 1_753_900_000_000 })
const item0 = YOGHURT_SCAN_REPLY.items[0]!
const PANEL = item0.printed_panel
const named = (product_name: string | null) => ({ ...PANEL, product_name })
const milk = (printed_panel: unknown) => ({ ...item0, name: 'Chocolate milk', brand: 'Dairyco', canonical_food_key: 'chocolate milk', printed_panel })

const scanOf = async (items: unknown[]): Promise<ScanResult> =>
  (await runPipeline(validatePayload({ ...YOGHURT_SCAN_REPLY, items })!, deps(), makeFoodDb(new Map())))!

describe('applyPanels', () => {
  it('a panel naming another product leaves the row alone', async () => {
    const items = [item0, milk(named('Oat Cookies'))].map((i, n) => (n === 0 ? { ...i, printed_panel: null } : i))
    const scan = await scanOf(items)
    const out = applyPanels(scan, items)
    expect(out.scan.meal.ingredients[1]).toBe(scan.meal.ingredients[1])
    expect(out.printed['item-1']!.label).toBe('unreadable')
  })

  it('one panel object on two items fills only the first', async () => {
    const shared = named('Almarai Chocolate Dairyco')
    const items = [{ ...item0, printed_panel: shared }, milk(shared)]
    const scan = await scanOf(items)
    const out = applyPanels(scan, items)
    expect(out.printed['item-0']!.label).toBe('applied')
    expect(out.printed['item-1']!.label).toBe('unreadable')
    expect(out.scan.meal.ingredients[1]).toBe(scan.meal.ingredients[1])
  })

  it('an implausible panel never fails the scan', async () => {
    const bad = { ...PANEL, serving_ml: null, serving_g: 100, per_serving: { ...PANEL.per_serving, calories_kcal: 1600 } }
    const items = [{ ...item0, printed_panel: bad }]
    const scan = await scanOf(items)
    const out = applyPanels(scan, items)
    expect(out.scan.meal.ingredients[0]).toBe(scan.meal.ingredients[0])
    expect(out.printed['item-0']!.label).toBe('unreadable')
    expect(out.scan.meal.ingredients).toHaveLength(1)
  })

  it('a malformed panel is unreadable and does not throw', async () => {
    const items = [{ ...item0, printed_panel: { per_serving: 'x' } }]
    const out = applyPanels(await scanOf([item0]), items)
    expect(out.printed['item-0']!.label).toBe('unreadable')
  })

  it('no panel: label null, brand kept, pack unit lower-cased', async () => {
    const items = [{ ...item0, printed_panel: null, pack_net_amount: 330, pack_net_unit: 'ML' }]
    const scan = await scanOf([{ ...item0, printed_panel: null }])
    const out = applyPanels(scan, items)
    expect(out.printed['item-0']).toMatchObject({ label: null, brand: 'Almarai', pack: { amount: 330, unit: 'ml' } })
  })

  it('an amount the user stated keeps its grams; the numbers come from the label', async () => {
    const scan = await scanOf([item0])
    const edited = { ...scan.meal.ingredients[0]!, grams: 180, gramPathway: 'user_edited' as const, assumptions: [] }
    const withEdit: ScanResult = {
      ...scan,
      meal: { ...scan.meal, ingredients: [edited] },
      items: [{ ...scan.items[0]!, row: edited, gramPathway: 'user_edited' }],
    }
    const out = applyPanels(withEdit, [item0])
    const r = out.scan.meal.ingredients[0]!
    const label = readLabel(PANEL, 'item-0', { pack: { amount: 360, unit: 'ml' } })
    if (!label.ok) throw new Error(label.code)
    expect(r).toMatchObject({ grams: 180, gramPathway: 'user_edited', assumptions: [], origin: 'label_ocr' })
    expect(r.nutrientSnapshot).toEqual(label.row.nutrientSnapshot)
    expect(out.printed['item-0']!.label).toBe('applied')
  })

  it('the meal-wide "how much of it" question goes with a lone label row, and stays while another item is on the plate', async () => {
    const portion = { question: { id: 'portion_eaten' }, state: 'highlighted' } as never
    const alone = await scanOf([item0])
    expect(applyPanels({ ...alone, questions: [portion] }, [item0]).scan.questions).toEqual([])
    const items = [item0, milk(null)]
    const two = await scanOf(items)
    expect(applyPanels({ ...two, questions: [portion] }, items).scan.questions).toEqual([portion])
  })

  describe('the amount a label read leaves on a scanned row', () => {
    // A per-30 g panel on a big bag: one serving is the label's only amount.
    const granola = { ...PANEL, serving_ml: null, serving_g: 30, servings_per_container: 15, pack_net_amount: 450, pack_net_unit: 'g' }
    const bowl = (grams: number) => ({ ...item0, name: 'Granola bowl', canonical_food_key: 'zzgranolaqq', is_beverage: false, beverage_category: null, food_form: 'piled', pack_net_amount: null, pack_net_unit: null, model_gram_estimate: grams, printed_panel: granola })
    const read = async (grams: number) => {
      const scan = await scanOf([bowl(grams)])
      expect(scan.meal.ingredients[0]).toMatchObject({ grams, gramPathway: 'model_guess' })
      return { scan, row: applyPanels(scan, [bowl(grams)]).scan.meal.ingredients[0]! }
    }

    it('a 300 g bowl stays 300 g: far from one 30 g serving, so only the numbers come from the label', async () => {
      const { scan, row } = await read(300)
      expect(row).toMatchObject({ origin: 'label_ocr', grams: 300, gramPathway: 'model_guess' })
      expect(row.bandHalfPct).toBe(scan.meal.ingredients[0]!.bandHalfPct)
      expect(row.nutrientSnapshot.kcal).toBeCloseTo((PANEL.per_serving.calories_kcal / 30) * 100, 6)
    })

    it('a scan that saw about one serving takes the printed serving', async () => {
      expect((await read(40)).row).toMatchObject({ origin: 'label_ocr', grams: 30, gramPathway: 'packaged_exact' })
    })

    it('a single-serve pack printed on the label is the amount, whatever the scan guessed', async () => {
      const carton = { ...PANEL, pack_net_amount: 360, pack_net_unit: 'ml', servings_per_container: 1 }
      const guessed = { ...item0, pack_net_amount: null, pack_net_unit: null, model_gram_estimate: 900, printed_panel: carton }
      const scan = await scanOf([guessed])
      expect(scan.meal.ingredients[0]!.gramPathway).not.toBe('packaged_exact')
      const label = readLabel(carton, 'item-0', {})
      if (!label.ok) throw new Error(label.code)
      expect(label.amountIsServing).toBe(false)
      expect(applyPanels(scan, [guessed]).scan.meal.ingredients[0]!.grams).toBe(label.row.grams)
    })
  })

  it('an applied row drops its oil row and its questions', async () => {
    const scan = await scanOf([item0])
    const oil = { ...scan.meal.ingredients[0]!, id: 'item-0-oil' }
    const withOil: ScanResult = {
      ...scan,
      meal: { ...scan.meal, ingredients: [...scan.meal.ingredients, oil] },
      items: [...scan.items, { ...scan.items[0]!, row: oil }],
      questions: [...scan.questions, { ...(scan.questions[0] ?? ({ question: { id: 'q' }, state: 'highlighted' } as never)), rowId: 'item-0' }],
    }
    const out = applyPanels(withOil, [item0])
    expect(out.scan.meal.ingredients.map((r) => r.id)).toEqual(['item-0'])
    expect(out.scan.items.map((i) => i.row.id)).toEqual(['item-0'])
    expect(out.scan.questions.some((q) => q.rowId === 'item-0')).toBe(false)
  })
})

describe('a table the model did not return', () => {
  it('one item, no panel, and the device read nutrition words: unreadable', async () => {
    const items = [{ ...item0, printed_panel: null }]
    const scan = await scanOf(items)
    expect(applyPanels(scan, items, ['Energy 96 kcal']).printed['item-0']!.label).toBe('unreadable')
    expect(applyPanels(scan, items, ['Almarai']).printed['item-0']!.label).toBeNull()
    expect(applyPanels(scan, items).printed['item-0']!.label).toBeNull()
  })

  it('never changes a two-item scan or an applied panel', async () => {
    const two = [{ ...item0, printed_panel: null }, milk(null)]
    const out = applyPanels(await scanOf(two), two, ['Energy 96 kcal'])
    expect(out.printed['item-0']!.label).toBeNull()
    expect(out.printed['item-1']!.label).toBeNull()
    expect(applyPanels(await scanOf([item0]), [item0], ['Energy 96 kcal']).printed['item-0']!.label).toBe('applied')
  })

  it('looksLikeNutritionText', () => {
    expect(looksLikeNutritionText(['Nutrition Facts'])).toBe(true)
    expect(looksLikeNutritionText(['per 100 ml'])).toBe(true)
    expect(looksLikeNutritionText(['per 100ml'])).toBe(true)
    expect(looksLikeNutritionText(['per 100g'])).toBe(true)
    expect(looksLikeNutritionText(['Per 100 ml'])).toBe(true)
    expect(looksLikeNutritionText(['per100g'])).toBe(true)
    expect(looksLikeNutritionText(['Calories 120'])).toBe(true)
    expect(looksLikeNutritionText(['Almarai', 'Chocolate'])).toBe(false)
    expect(looksLikeNutritionText(['Energy Drink'])).toBe(false)
    expect(looksLikeNutritionText(['Energy 96 kcal'])).toBe(true)
    expect(looksLikeNutritionText([])).toBe(false)
  })
})

describe('panelKey and panelNamesItem', () => {
  it('keys a panel by its numbers and rejects non-panels', () => {
    expect(panelKey(PANEL)).toBe(JSON.stringify([null, 100, 96, 9, 10, 2.2]))
    expect(panelKey(null)).toBeNull()
    expect(panelKey({ per_serving: 'x' })).toBeNull()
  })

  it('matches on a shared word of three letters or more', () => {
    expect(panelNamesItem(named('ALMARAI Protein'), { name: 'x', brand: 'Almarai' })).toBe(true)
    expect(panelNamesItem(named('Oat Cookies'), { name: 'Chocolate milk', brand: 'Dairyco' })).toBe(false)
    expect(panelNamesItem(named(null), { name: 'Chocolate milk' })).toBe(false)
    expect(panelNamesItem(named('Ab Cd'), { name: 'Ab Cd' })).toBe(false)
  })

  it('never matches on a common word', () => {
    expect(panelNamesItem(named('Cookies with Chocolate'), { name: 'Milk with Honey' })).toBe(false)
    expect(panelNamesItem(named('The Bar for Kids and Adults'), { name: 'The Milk and Honey for Breakfast', brand: 'From Farm' })).toBe(false)
    const target = { name: 'Milk with Honey', brand: null }
    const other = { name: 'Cookies with Chocolate', brand: null, printed_panel: named(null) }
    expect(pickPanelFor([other], target, { soleItem: false, usedKeys: new Set() })).toBeNull()
  })
})

describe('pickPanelFor', () => {
  const a = named('Oat Cookies')
  const b = { ...named(null), per_serving: { ...PANEL.per_serving, calories_kcal: 80 } }
  const cookies = { name: 'Oat cookies', brand: 'Bakeco', printed_panel: a }
  const choc = { name: 'Chocolate milk', brand: 'Dairyco', printed_panel: b }
  const none = new Set<string>()
  const target = { name: 'Chocolate milk', brand: null }

  it('sole item takes the first candidate', () => {
    expect(pickPanelFor([cookies, choc], target, { soleItem: true, usedKeys: none })).toBe(a)
  })
  it('the item that names the target gives its panel, even one with no printed name', () => {
    expect(pickPanelFor([cookies, choc], target, { soleItem: false, usedKeys: none })).toBe(b)
  })
  it('the only panel on another product is not taken', () => {
    expect(pickPanelFor([cookies, { ...choc, printed_panel: null }], target, { soleItem: false, usedKeys: none })).toBeNull()
  })
  it('two matching items give null', () => {
    expect(pickPanelFor([choc, { ...choc, printed_panel: a }], target, { soleItem: false, usedKeys: none })).toBeNull()
  })
  it('skips used keys', () => {
    expect(pickPanelFor([cookies, choc], target, { soleItem: true, usedKeys: new Set([panelKey(a)!]) })).toBe(b)
    expect(pickPanelFor([cookies, choc], target, { soleItem: false, usedKeys: new Set([panelKey(b)!]) })).toBeNull()
  })
})

describe('offersLabelPhoto', () => {
  const facts = (over: Partial<PrintedFacts>): PrintedFacts => ({ name: 'x', brand: null, pack: null, label: null, ...over })
  it('offers for a database row with a brand, or an unreadable panel', () => {
    expect(offersLabelPhoto({ id: 'item-0', origin: 'db_search' }, facts({ brand: 'Almarai' }))).toBe(true)
    expect(offersLabelPhoto({ id: 'item-0', origin: 'db_search' }, facts({ label: 'unreadable' }))).toBe(true)
  })
  it('does not offer for label rows, added rows or no facts', () => {
    expect(offersLabelPhoto({ id: 'item-0', origin: 'label_ocr' }, facts({ brand: 'Almarai' }))).toBe(false)
    expect(offersLabelPhoto({ id: 'added-1', origin: 'db_search' }, facts({ brand: 'Almarai' }))).toBe(false)
    expect(offersLabelPhoto({ id: 'item-0', origin: 'db_search' }, undefined)).toBe(false)
  })
})
