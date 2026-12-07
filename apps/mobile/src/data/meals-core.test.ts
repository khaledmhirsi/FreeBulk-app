import { beforeEach, describe, expect, it } from 'vitest'
import { migrate, type DbAdapter } from '@nutai/db-adapter'
import { openMemoryDb } from '@nutai/db-adapter/node'
import {
  deleteMealCore,
  getMealCore,
  logAgainCore,
  mealIngredientsCore,
  quickAddCore,
  recentMealsCore,
  sameAsYesterdayCore,
  removeItemCore,
  restoreMealCore,
  gramsEdit,
  gramsToCommit,
  mealExtras,
  extraText,
  portionNote,
  quickAddNote,
  mealTitlesForDayCore,
  previewMeal,
  restoreItemGramsCore,
  setItemGramsCore,
  setMealSlotCore,
} from './meals-core'
import { logSavedMealCore, saveMealTemplateCore } from './saved-meals-core'
import { dayTotalsCore } from './today-core'

let db: DbAdapter
const TODAY = '2026-10-16'
const at = (day: number, hour: number) => new Date(2026, 9, day, hour).getTime()
const NOW = at(16, 12)

beforeEach(async () => {
  db = openMemoryDb()
  await db.exec('PRAGMA foreign_keys = ON;')
  await migrate(db, NOW)
})

/** Items are [name, grams]; every food is 200 kcal / 20 g protein per 100 g. */
async function meal(when: number, items: Array<[string, number]>, fraction = 1): Promise<number> {
  const d = new Date(when)
  const date = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
  const m = await db.run(
    `INSERT INTO meals (logged_at, local_date, meal_slot, photo_uri, portion_eaten_fraction, analysis_status, engine_id, created_at)
     VALUES (?,?,?,?,?,'complete','scan',?)`,
    [when, date, 'lunch', 'file:///photo.jpg', fraction, when],
  )
  const id = Number(m.lastInsertRowId)
  let sort = 0
  for (const [name, grams] of items) {
    await db.run(
      `INSERT INTO log_items (meal_id, matched_food_id, matched_food_source, display_name, grams, gram_pathway, portion_source,
                              snap_energy_kcal, snap_protein_g, snap_fat_g, snap_carb_g, snap_fiber_g, band_half_pct,
                              assumptions_json, sort_order, logged_at)
       VALUES (?, 7, 'corpus', ?, ?, 'model_guess', 'vision_model', 200, 20, 10, 5, 3, 0.2, '[]', ?, ?)`,
      [id, name, grams, sort++, when],
    )
  }
  return id
}

const dump = async () => ({
  meals: await db.all('SELECT * FROM meals ORDER BY id'),
  items: await db.all('SELECT * FROM log_items ORDER BY id'),
})

describe('delete and undo', () => {
  it('deleting a meal removes it from the day; restoring puts back the exact rows and totals', async () => {
    await meal(at(16, 8), [['Oats', 80]])
    const id = await meal(NOW, [['Rice', 150], ['Chicken', 120]], 0.5)
    const before = { totals: await dayTotalsCore(db, TODAY), rows: await dump() }

    const snapshot = await deleteMealCore(db, id)
    expect(await getMealCore(db, id)).toBeNull()
    expect((await dayTotalsCore(db, TODAY)).kcal).toBeCloseTo(160)
    expect(await db.all('SELECT id FROM log_items WHERE meal_id = ?', [id])).toHaveLength(0)

    await restoreMealCore(db, snapshot)
    expect(await dayTotalsCore(db, TODAY)).toEqual(before.totals)
    expect(await dump()).toEqual(before.rows)
  })

  it('removing one item keeps the meal; undo restores that item', async () => {
    const id = await meal(NOW, [['Rice', 150], ['Chicken', 100]])
    const before = await dump()
    const rice = (await getMealCore(db, id))!.items[0]!

    const snapshot = await removeItemCore(db, rice.id)
    expect(snapshot.meal).toBeNull()
    expect((await getMealCore(db, id))!.items.map((i) => i.name)).toEqual(['Chicken'])
    expect((await dayTotalsCore(db, TODAY)).kcal).toBeCloseTo(200)

    await restoreMealCore(db, snapshot)
    expect(await dump()).toEqual(before)
  })

  it('removing the last item deletes the meal, and undo brings both back', async () => {
    const id = await meal(NOW, [['Rice', 150]])
    const before = await dump()
    const snapshot = await removeItemCore(db, (await getMealCore(db, id))!.items[0]!.id)
    expect(await db.all('SELECT id FROM meals')).toHaveLength(0)
    await restoreMealCore(db, snapshot)
    expect(await dump()).toEqual(before)
  })

  it('still restores when a meal logged in the meantime took the freed ids', async () => {
    const id = await meal(NOW, [['Rice', 150]])
    const before = await dayTotalsCore(db, TODAY)
    const snapshot = await deleteMealCore(db, id)
    const intruder = await meal(NOW, [['Soup', 300]])
    expect(intruder).toBe(id)

    await restoreMealCore(db, snapshot)
    const totals = await dayTotalsCore(db, TODAY)
    expect(totals.mealCount).toBe(2)
    expect(totals.kcal).toBeCloseTo(before.kcal + 600)
    expect((await getMealCore(db, intruder))!.items.map((i) => i.name)).toEqual(['Soup'])
  })
})

describe('meal photo', () => {
  it('exposes the stored photo_uri, or null when there is none', async () => {
    const id = await meal(NOW, [['Rice', 100]])
    expect((await getMealCore(db, id))!.photoUri).toBe('file:///photo.jpg')
    await db.run('UPDATE meals SET photo_uri = NULL WHERE id = ?', [id])
    expect((await getMealCore(db, id))!.photoUri).toBeNull()
  })
})

describe('ml rows', () => {
  it('a logged ml row reads back its density; an older row reads null', async () => {
    const id = await meal(NOW, [['Juice', 208], ['Rice', 100]])
    await db.run(`UPDATE log_items SET assumptions_json = ? WHERE display_name = 'Juice'`, [
      JSON.stringify([{ type: 'amount_ml', gPerMl: 1.04, userConfirmed: true }]),
    ])
    const items = (await getMealCore(db, id))!.items
    expect(items.map((i) => i.gPerMl)).toEqual([1.04, null])
  })
})

describe('editing grams', () => {
  it('changes the meal and day totals, which are derived, and marks the row as user-edited', async () => {
    const id = await meal(NOW, [['Rice', 100], ['Chicken', 100]])
    const rice = (await getMealCore(db, id))!.items[0]!
    expect((await dayTotalsCore(db, TODAY)).kcal).toBeCloseTo(400)

    await setItemGramsCore(db, rice.id, 250)
    const edited = (await getMealCore(db, id))!
    expect(edited.kcal).toBeCloseTo(700)
    expect(edited.protein_g).toBeCloseTo(70)
    expect((await dayTotalsCore(db, TODAY)).kcal).toBeCloseTo(700)
    const row = await db.get<{ gram_pathway: string }>('SELECT gram_pathway FROM log_items WHERE id = ?', [rice.id])
    expect(row?.gram_pathway).toBe('user_edited')
  })

  it('undo puts back the grams AND the estimate flag the edit replaced', async () => {
    const id = await meal(NOW, [['Rice', 150]])
    const rice = (await getMealCore(db, id))!.items[0]!
    const before = await db.get('SELECT * FROM log_items WHERE id = ?', [rice.id])
    const prior = await setItemGramsCore(db, rice.id, 200)
    await restoreItemGramsCore(db, rice.id, prior)
    expect(await db.get('SELECT * FROM log_items WHERE id = ?', [rice.id])).toEqual(before)
  })

  it('rejects grams that are not a positive number', async () => {
    const id = await meal(NOW, [['Rice', 100]])
    const rice = (await getMealCore(db, id))!.items[0]!
    await expect(setItemGramsCore(db, rice.id, 0)).rejects.toThrow()
    await expect(setItemGramsCore(db, rice.id, Number.NaN)).rejects.toThrow()
    expect((await getMealCore(db, id))!.items[0]!.grams).toBe(100)
  })
})

describe('editing grams: nothing is written until the edit is finished', () => {
  it('ignores an abandoned, empty, zero or unchanged entry, so it can never become the logged value', () => {
    // The field shows 200. Backspace twice on the way out, or "1" on the way to "150": drafts, not edits to write blind.
    expect(gramsEdit('', 200)).toBeNull()
    expect(gramsEdit('0', 200)).toBeNull()
    expect(gramsEdit('abc', 200)).toBeNull()
    expect(gramsEdit('200', 200)).toBeNull()
    expect(gramsEdit('150', 150.04)).toBeNull() // the field shows 150: leaving it untouched changes nothing
    expect(gramsEdit('150', 200)).toBe(150)
    expect(gramsEdit('62,5', 200)).toBe(62.5)
  })

  it('commits a finished edit once, and never while the sheet is closing', () => {
    const edit = { text: '2', logged: 200, closing: false }
    expect(gramsToCommit(edit)).toBe(2)
    // The field shows 200, two backspaces, then Close or a swipe down: the blur that follows writes nothing.
    expect(gramsToCommit({ ...edit, closing: true })).toBeNull()
    expect(gramsToCommit({ text: '150', logged: 200, closing: true, lastCommitted: 120 })).toBeNull()
    // Log Again wrote the draft; the field's own delayed commit arrives before the log was re-read.
    expect(gramsToCommit({ text: '150', logged: 200, closing: false, lastCommitted: 150 })).toBeNull()
    // A different value after that is a new edit; so is the old value again after an Undo wrote 200 back.
    expect(gramsToCommit({ text: '180', logged: 200, closing: false, lastCommitted: 150 })).toBe(180)
    expect(gramsToCommit({ text: '150', logged: 150, closing: false, lastCommitted: 200 })).toBe(150)
    expect(gramsToCommit({ text: '', logged: 200, closing: false, lastCommitted: 150 })).toBeNull()
  })

  it('previews the totals of a draft without storing it', async () => {
    const id = await meal(NOW, [['Rice', 200], ['Chicken', 100]], 0.5)
    const logged = (await getMealCore(db, id))!
    const rice = logged.items[0]!

    const preview = previewMeal(logged, { [rice.id]: 2 })
    expect(preview.items[0]).toMatchObject({ grams: 2, kcal: rice.kcal / 100 })
    expect(preview.kcal).toBeCloseTo(logged.kcal - rice.kcal * 0.99)
    expect(preview.items[1]).toBe(logged.items[1])
    expect(previewMeal(logged, {})).toEqual(logged)

    // Still 200 g in the log: closing the sheet here loses the draft and nothing else.
    expect(await getMealCore(db, id)).toEqual(logged)

    // Committed, then undone: the previous grams and totals are back.
    await setItemGramsCore(db, rice.id, gramsEdit('150', rice.grams)!)
    expect((await getMealCore(db, id))!.kcal).toBeCloseTo(previewMeal(logged, { [rice.id]: 150 }).kcal)
    await setItemGramsCore(db, rice.id, rice.grams)
    expect((await getMealCore(db, id))!.kcal).toBeCloseTo(logged.kcal)
  })
})

describe('log again', () => {
  it('copies the items to a new meal with a new timestamp and leaves the original alone', async () => {
    const src = await meal(at(15, 19), [['Rice', 150], ['Chicken', 120]], 0.5)
    const copyId = await logAgainCore(db, src, NOW)
    expect(copyId).not.toBe(src)

    const [original, copy] = [(await getMealCore(db, src))!, (await getMealCore(db, copyId))!]
    expect(copy.loggedAt).toBe(NOW)
    expect(copy.localDate).toBe(TODAY)
    expect(original.localDate).toBe('2026-10-15')
    expect(copy.items.map((i) => [i.name, i.grams])).toEqual([['Rice', 150], ['Chicken', 120]])
    expect(copy.kcal).toBeCloseTo(original.kcal)
    expect((await dayTotalsCore(db, TODAY)).kcal).toBeCloseTo(270)

    const items = await db.all<{ logged_at: number; snap_fiber_g: number; band_half_pct: number }>(
      'SELECT logged_at, snap_fiber_g, band_half_pct FROM log_items WHERE meal_id = ?',
      [copyId],
    )
    expect(items.every((i) => i.logged_at === NOW && i.snap_fiber_g === 3 && i.band_half_pct === 0.2)).toBe(true)
  })

  it('refuses a meal that does not exist', async () => {
    await expect(logAgainCore(db, 999, NOW)).rejects.toThrow()
  })
})

describe('save as meal', () => {
  it('a logged meal saved as a template relogs to the same numbers, portion eaten included', async () => {
    const src = await meal(at(15, 19), [['Rice', 150], ['Chicken', 120]], 0.5)
    const original = (await getMealCore(db, src))!
    const templateId = await saveMealTemplateCore(db, 'Usual dinner', await mealIngredientsCore(db, src), NOW)
    const relogged = (await getMealCore(db, await logSavedMealCore(db, templateId, NOW)))!
    expect(relogged.kcal).toBeCloseTo(original.kcal)
    expect(relogged.protein_g).toBeCloseTo(original.protein_g)
    expect(relogged.items.map((i) => [i.name, i.grams])).toEqual([['Rice', 75], ['Chicken', 60]])
  })
})

describe('quick add', () => {
  it('logs typed calories as a flagged user estimate; blank macros stay unknown, not zero', async () => {
    const id = await quickAddCore(db, { name: ' Protein bar ', kcal: 220, protein_g: 20 }, NOW)
    const logged = (await getMealCore(db, id))!
    expect(logged.items).toHaveLength(1)
    expect(logged.items[0]).toMatchObject({ name: 'Protein bar', isEstimate: true, source: 'estimate', kcal: 220, protein_g: 20 })
    const totals = await dayTotalsCore(db, TODAY)
    expect(totals).toMatchObject({ kcal: 220, protein_g: 20, carbs_g: 0, mealCount: 1 })
    const row = await db.get<{ snap_carb_g: number | null }>('SELECT snap_carb_g FROM log_items WHERE meal_id = ?', [id])
    expect(row?.snap_carb_g).toBeNull()
  })

  it('refuses a missing or absurd calorie number and writes nothing', async () => {
    await expect(quickAddCore(db, { kcal: 0 }, NOW)).rejects.toThrow()
    await expect(quickAddCore(db, { kcal: 50_000 }, NOW)).rejects.toThrow()
    await expect(quickAddCore(db, { kcal: 200, fat_g: -1 }, NOW)).rejects.toThrow()
    expect(await db.all('SELECT id FROM meals')).toHaveLength(0)
  })
})

describe('recent meals', () => {
  it('offers yesterday first, then the most frequent, and hides what is already logged today', async () => {
    await meal(at(10, 8), [['Oats', 80]])
    await meal(at(12, 8), [['Oats', 80]])
    await meal(at(13, 8), [['Oats', 80]])
    const pasta = await meal(at(15, 19), [['Pasta', 200], ['Sauce', 100]])
    await meal(at(14, 13), [['Wrap', 180]])
    await meal(at(1, 13), [['Too old', 100]])

    let recent = await recentMealsCore(db, TODAY)
    expect(recent.map((r) => r.title)).toEqual(['Pasta and Sauce', 'Oats', 'Wrap'])
    expect(recent[0]).toMatchObject({ mealId: pasta, fromYesterday: true, count: 1, itemCount: 2, kcal: 600 })
    expect(recent[1]).toMatchObject({ fromYesterday: false, count: 3 })

    await logAgainCore(db, pasta, NOW)
    recent = await recentMealsCore(db, TODAY)
    expect(recent.map((r) => r.title)).toEqual(['Oats', 'Wrap'])
  })

  it('treats the same food at a different amount as a different meal', async () => {
    await meal(at(15, 8), [['Oats', 80]])
    await meal(at(14, 8), [['Oats', 120]])
    expect(await recentMealsCore(db, TODAY)).toHaveLength(2)
  })
})

describe('same as yesterday', () => {
  const slot = (id: number, s: string | null) => db.run('UPDATE meals SET meal_slot = ? WHERE id = ?', [s, id])

  it('offers yesterday’s breakfast at 08:00 until today has one; not at 16:00; ignores drafts', async () => {
    const oats = await meal(at(15, 7), [['Milk', 100], ['Oats', 150]])
    await slot(oats, 'breakfast')
    const draft = await meal(at(15, 9), [['Pancakes', 300]])
    await slot(draft, 'breakfast')
    await db.run(`UPDATE meals SET analysis_status = 'draft' WHERE id = ?`, [draft])

    expect(await sameAsYesterdayCore(db, TODAY, 8)).toMatchObject({ mealId: oats, title: 'Oats and Milk', kcal: 500, protein_g: 50, itemCount: 2 })
    expect(await sameAsYesterdayCore(db, TODAY, 16)).toBeNull()

    const todays = await meal(at(16, 8), [['Eggs', 100]])
    await slot(todays, null) // bucketed by its 08:00 logged hour
    expect(await sameAsYesterdayCore(db, TODAY, 8)).toBeNull()
  })
})

describe('mealExtras', () => {
  it('sums fibre from the snapshot like calories, and marks unlisted nutrients as lower bounds', async () => {
    const id = await meal(NOW, [['Rice', 150], ['Chicken', 100]], 0.5)
    await db.run('UPDATE log_items SET snap_sugar_g = 2, snap_sodium_mg = 400 WHERE display_name = ?', ['Rice'])
    const x = mealExtras((await getMealCore(db, id))!.items)
    expect(x.fiber_g).toEqual({ value: 3.75, partial: false, listed: true })
    expect(x.sugar_g).toEqual({ value: 1.5, partial: true, listed: true })
    expect(x.sodium_mg).toEqual({ value: 300, partial: true, listed: true })
  })
})

describe('one title for a meal', () => {
  /** Chicken is the biggest by calories at its grams, though it is not first. */
  async function emulatorMeal(): Promise<number> {
    return meal(at(15, 12), [['Eggs (whole)', 88], ['Chicken breast (cooked)', 150], ['Whole milk', 290]])
  }
  // meal() gives every food 200 kcal per 100 g, so make the foods differ like real ones.
  const reprice = (id: number) =>
    db.run(
      `UPDATE log_items SET snap_energy_kcal = CASE display_name WHEN 'Eggs (whole)' THEN 143 WHEN 'Chicken breast (cooked)' THEN 165 ELSE 61 END WHERE meal_id = ?`,
      [id],
    )

  it('the Summary row, Log Again and Same as yesterday name the most caloric item, like Review and the meal screen', async () => {
    const id = await emulatorMeal()
    await reprice(id)
    await db.run('UPDATE meals SET meal_slot = ? WHERE id = ?', ['breakfast', id])
    expect((await mealTitlesForDayCore(db, '2026-10-15')).get(id)).toBe('Chicken breast (cooked) +2')
    expect((await recentMealsCore(db, TODAY))[0]!.title).toBe('Chicken breast (cooked) +2')
    expect((await getMealCore(db, id))!.items.map((i) => i.kcal)).toEqual([88 * 1.43, 150 * 1.65, 290 * 0.61].map((n) => expect.closeTo(n, 5)))
  })
  it('the day title is scaled by portion eaten without changing the winner', async () => {
    const id = await emulatorMeal()
    await reprice(id)
    await db.run('UPDATE meals SET portion_eaten_fraction = 0.5 WHERE id = ?', [id])
    expect((await mealTitlesForDayCore(db, '2026-10-15')).get(id)).toBe('Chicken breast (cooked) +2')
  })
})

describe('meal detail and its extras', () => {
  it('getMealCore exposes portionEatenFraction', async () => {
    const id = await meal(NOW, [['Chicken', 200]], 0.5)
    const detail = (await getMealCore(db, id))!
    expect(detail.portionEatenFraction).toBe(0.5)
    expect(detail.items[0]!.grams).toBe(200)
    expect(portionNote(0.5)).toContain('half')
    expect(portionNote(0.25)).toContain('25%')
    expect(portionNote(1)).toBeNull()
    expect(portionNote(0.996)).toBeNull()
    expect(portionNote(0.5)).toContain('totals')
  })
  it('says Not listed when no item lists a nutrient, never 0+', () => {
    const fmt = (n: number) => String(Math.round(n))
    expect(extraText({ value: 0, partial: true, listed: false }, 'g', fmt)).toBe('Not listed')
    expect(extraText({ value: 3.4, partial: true, listed: true }, 'g', fmt)).toBe('3+ g')
    expect(extraText({ value: 4, partial: false, listed: true }, 'g', fmt)).toBe('4 g')
    expect(extraText({ value: 0, partial: false, listed: true }, 'mg', fmt)).toBe('0 mg')
    // One item lists a real 0, another lists nothing: 0+, not "Not listed".
    expect(extraText({ value: 0, partial: true, listed: true }, 'g', fmt)).toBe('0+ g')
  })
  it('gramsEdit shares the amount parser: bounded at 5,000', () => {
    expect(gramsEdit('5001', 200)).toBeNull()
    expect(gramsEdit('5000', 200)).toBe(5000)
  })
})

describe('quick add footer', () => {
  it('shows why Log is off as soon as anything is typed, such as only protein', () => {
    expect(quickAddNote(['', '30', '', ''], 'Enter the calories.')).toBe('Enter the calories.')
    expect(quickAddNote(['', '', '', ''], 'Enter the calories.')).toBeNull()
    expect(quickAddNote(['300', '', '', ''], null)).toBeNull()
  })
})

describe('log again and quick add slot', () => {
  const DINNER_TIME = new Date(2026, 11, 7, 19, 40).getTime()
  const read = (m: number) => db.get('SELECT meal_slot, slot_chosen FROM meals WHERE id = ?', [m])

  it('logAgainCore stamps the chosen slot, else the clock slot', async () => {
    const src = await meal(NOW, [['Rice', 150]])
    expect(await read(await logAgainCore(db, src, DINNER_TIME, 'lunch'))).toEqual({ meal_slot: 'lunch', slot_chosen: 1 })
    expect(await read(await logAgainCore(db, src, DINNER_TIME))).toEqual({ meal_slot: 'dinner', slot_chosen: 0 })
  })
  it('quickAddCore stamps the chosen slot, else the clock slot', async () => {
    expect(await read(await quickAddCore(db, { kcal: 220 }, DINNER_TIME, 'lunch'))).toEqual({ meal_slot: 'lunch', slot_chosen: 1 })
    expect(await read(await quickAddCore(db, { kcal: 220 }, DINNER_TIME))).toEqual({ meal_slot: 'dinner', slot_chosen: 0 })
  })
})

describe('setMealSlotCore', () => {
  it('moves the meal and marks the slot as chosen', async () => {
    const id = await meal(NOW, [['Rice', 100]])
    await setMealSlotCore(db, id, 'dinner')
    await setMealSlotCore(db, id, 'lunch')
    expect(await db.get('SELECT meal_slot, slot_chosen FROM meals WHERE id = ?', [id])).toEqual({ meal_slot: 'lunch', slot_chosen: 1 })
  })
})
