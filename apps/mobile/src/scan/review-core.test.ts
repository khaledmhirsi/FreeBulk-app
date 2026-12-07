import { describe, expect, it } from 'vitest'
import type { IngredientRow } from '@nutai/core-schema'
import { AMOUNT_TO_CONFIRM } from './describe-core'
import { domainOf, editorLeads, portionChipChosen, portionLine, reviewMenuActions, rowSource, rowShowsRange, rowStartsExpanded, withPortionQuestion } from './review-core'

type Row = Pick<IngredientRow, 'origin' | 'sourceUrl' | 'isEstimate' | 'sourceFoodId' | 'gramPathway'>
const row = (over: Partial<Row> = {}): Row => ({
  origin: 'db_search', sourceUrl: null, isEstimate: false, sourceFoodId: '1', gramPathway: 'model_guess', ...over,
})

describe('where a row came from', () => {
  it('pack amount with web numbers reads "From the pack · rawa.qa"', () => {
    const s = rowSource(row({ origin: 'web_lookup', sourceUrl: 'https://www.rawa.qa/p/1', gramPathway: 'packaged_exact' }))
    expect(s).toEqual({ text: 'From the pack · rawa.qa', tone: 'secondary', icon: 'link' })
  })

  it('pack amount with a database match reads "From the pack · USDA database"', () => {
    const s = rowSource(row({ gramPathway: 'packaged_exact' }))
    expect(s).toEqual({ text: 'From the pack · USDA database', tone: 'secondary', icon: 'verified' })
  })

  it('pack amount on an AI estimate reads "From the pack · AI estimate" in the uncertain tone', () => {
    const s = rowSource(row({ origin: 'vision_model', isEstimate: true, sourceFoodId: null, gramPathway: 'packaged_exact' }))
    expect(s).toEqual({ text: 'From the pack · AI estimate', tone: 'uncertain', icon: 'sparkles' })
  })

  it('a typed amount drops "From the pack"', () => {
    expect(rowSource(row({ gramPathway: 'user_edited' })).text).toBe('USDA database')
  })

  it('a label row still reads "From the label"', () => {
    expect(rowSource(row({ origin: 'label_ocr', gramPathway: 'packaged_exact' })).text).toBe('From the label')
  })

  it('a web row reads "From rawa.qa", www stripped', () => {
    expect(rowSource(row({ origin: 'web_lookup', sourceUrl: 'https://www.rawa.qa/x' })).text).toBe('From rawa.qa')
    expect(domainOf('http://shop.example.com/a')).toBe('shop.example.com')
  })

  it('an unmatched row reads "Not matched yet: nothing counted"', () => {
    const s = rowSource(row({ sourceFoodId: null, gramPathway: 'packaged_exact' }))
    expect(s).toEqual({ text: 'Not matched yet: nothing counted', tone: 'uncertain', icon: 'help' })
  })
})

describe('the review More menu', () => {
  const base = { fixable: false, described: false, blocked: false, templateSaved: false, share: false, savePhoto: false }
  const labels = (over: Partial<typeof base>) => reviewMenuActions({ ...base, ...over }).map((a) => a.label)

  it('a fixable photo meal: Save Meal, Fix, Share, Save to Photos, in that order', () => {
    expect(reviewMenuActions({ ...base, fixable: true, share: true, savePhoto: true })).toEqual([
      { id: 'save-meal', label: 'Save Meal' },
      { id: 'fix', label: 'Fix' },
      { id: 'share', label: 'Share' },
      { id: 'save-photo', label: 'Save to Photos' },
    ])
  })

  it('a described meal offers Edit Text, not Fix', () => {
    expect(labels({ described: true })).toEqual(['Save Meal', 'Edit Text'])
  })

  it('a blocked meal cannot be saved from the menu', () => {
    expect(labels({ blocked: true, fixable: true })).toEqual(['Fix'])
    expect(labels({ blocked: true })).toEqual([])
  })

  it('a saved template reads "Saved"', () => {
    expect(reviewMenuActions({ ...base, templateSaved: true })).toEqual([{ id: 'save-meal', label: 'Saved' }])
  })
})

describe('which ingredient rows start open', () => {
  type R = Parameters<typeof rowStartsExpanded>[0]
  const r = (over: Partial<R> = {}): R => ({ grams: 100, assumptions: [], sourceFoodId: '1', origin: 'db_search', ...over })

  it('a one-row meal starts expanded; in a longer meal only rows needing an amount or a food do', () => {
    expect(rowStartsExpanded(r(), 1)).toBe(true)
    expect(rowStartsExpanded(r(), 3)).toBe(false)
    expect(rowStartsExpanded(r({ sourceFoodId: null }), 3)).toBe(true)
    expect(rowStartsExpanded(r({ grams: 0, assumptions: [{ type: AMOUNT_TO_CONFIRM, userConfirmed: false }] as R['assumptions'] }), 3)).toBe(true)
  })
})

describe('the range chip', () => {
  type R = Parameters<typeof rowShowsRange>[0]
  const r = (over: Partial<R> = {}): R => ({ grams: 100, assumptions: [], sourceFoodId: '1', origin: 'db_search', ...over })

  it('is hidden while a row has no amount or no food, so it never reads 0-0 kcal', () => {
    expect(rowShowsRange(r())).toBe(true)
    expect(rowShowsRange(r({ grams: 0, assumptions: [{ type: AMOUNT_TO_CONFIRM, userConfirmed: false }] as R['assumptions'] }))).toBe(false)
    expect(rowShowsRange(r({ sourceFoodId: null }))).toBe(false)
  })
})

describe('a lone row', () => {
  it('only a lone row leads with its editor', () => {
    expect(editorLeads(1)).toBe(true)
    expect(editorLeads(0)).toBe(false)
    expect(editorLeads(2)).toBe(false)
  })
})

describe('"how much of it" is one answer for the whole meal', () => {
  it('the Assumptions line states the fraction in force', () => {
    expect(portionLine(1)).toBe('Assuming you ate all of it')
    expect(portionLine(0.5)).toBe('Logging about half of it')
    expect(portionLine(0.25)).toBe('Logging a little of it')
    expect(portionLine(0.4)).toBe('Logging 40% of it')
  })

  it('the lit chip is the fraction in force: a kept "about half" shows after a Fix with nothing tapped', () => {
    expect(portionChipChosen('0.5', 0.5, false)).toBe(true)
    expect(portionChipChosen('1.0', 0.5, false)).toBe(false)
    // An answer tapped earlier on another chip row cannot light a chip the meal no longer uses.
    expect(portionChipChosen('1.0', 0.5, true)).toBe(false)
  })

  it('"all of it" is the default: lit only once the user has said so', () => {
    expect(portionChipChosen('1.0', 1, false)).toBe(false)
    expect(portionChipChosen('1.0', 1, true)).toBe(true)
  })

  it('a kept fraction below one always has its line, even when the reply brought no portion question', () => {
    const added = withPortionQuestion([], 0.5)
    expect(added).toHaveLength(1)
    expect(added[0]).toMatchObject({ state: 'pre_answered', question: { id: 'portion_eaten' } })
    expect('rowId' in added[0]!).toBe(false)
    // Nothing to add when it is already there, or when all of it is logged.
    expect(withPortionQuestion(added, 0.5)).toBe(added)
    expect(withPortionQuestion([], 1)).toEqual([])
  })
})
