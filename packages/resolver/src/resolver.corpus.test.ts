import { existsSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { DbAdapter } from '@nutai/db-adapter'
import { openNodeDb } from '@nutai/db-adapter/node'
import { resolveByText, searchFoods } from './index.js'
import { STAPLES } from './staples.fixture.js'

/**
 * Staples against the REAL corpus, asserting the top-1 row by name.
 *
 * The data gate (golden-queries.mjs) only checks that a hit CONTAINS the word —
 * "Cheese, ricotta, whole milk" passes /milk/. This suite checks what the user is
 * actually shown: the provisional top row for the key the model emits.
*/

const DB_PATH = join(dirname(fileURLToPath(import.meta.url)), '../../../apps/mobile/assets/nutrition.db')
const maybe = existsSync(DB_PATH) ? describe : describe.skip


maybe('resolver staples against the real USDA corpus', () => {
  let db: DbAdapter
  beforeAll(() => {
    db = openNodeDb(DB_PATH, { readonly: true })
  })
  afterAll(async () => {
    await db.close()
  })

  async function top(key: string, prep?: string) {
    const r = await resolveByText(db, {
      canonicalFoodKey: key,
      observedBrand: null,
      prepFacet: prep ?? null,
      modelCategory: null,
      estimatedGrams: null,
    })
    const o = r.outcome
    const name = o.kind === 'auto_accept' ? o.match.name : o.kind === 'disambiguate' ? o.candidates[0]?.name : undefined
    return { kind: o.kind, name: name ?? '(miss)' }
  }

  for (const s of STAPLES) {
    it(`${s.key} → ${s.top.source}${s.auto ? ' (auto-accept)' : ''}`, async () => {
      const r = await top(s.key, s.prep)
      expect(r.name).toMatch(s.top)
      if (s.auto) expect(r.kind).toBe('auto_accept')
    })
  }

  // "egg wrap" has no row; the ladder retries with "egg" alone. A row for one
  // ingredient of the dish is not the dish: the model's estimate must stand.
  for (const key of ['egg wrap', 'chicken shawarma', 'beef burger', 'chicken biryani', 'egg fried rice', 'falafel wrap', 'cheese manakish', 'chicken tikka masala']) {
    it(`"${key}" is a miss that still offers the nearest rows`, async () => {
      const r = await resolveByText(db, { canonicalFoodKey: key, observedBrand: null, prepFacet: null, modelCategory: null, estimatedGrams: 300 })
      expect(r.outcome.kind).toBe('miss')
      expect(r.outcome.kind === 'miss' && r.outcome.candidates?.length).toBeGreaterThan(0)
      expect(r.zeroHit).toBe(false)
    })
  }

  // A modifier dropped after the comma leaves the whole food: still a match.
  for (const [key, first] of [
    ['rice, basmati, cooked', /^Rice, white/],
    ['chicken breast, sousvide', /^Chicken, broilers? or fryers, breast/],
  ] as const) {
    it(`"${key}" still matches without its trailing modifier`, async () => {
      const r = await top(key)
      expect(r.kind).not.toBe('miss')
      expect(r.name).toMatch(first)
    })
  }

  // A bare name ties many variants on fit; the everyday one must lead, not the
  // shortest name FTS happens to rank first ("Milk, sheep, fluid").
  for (const [q, first] of [
    ['milk', /^Milk, whole, 3\.25%/],
    ['bread', /^Bread, white, commercially prepared/],
    ['rice', /^Rice, white, long-grain, regular/],
  ] as const) {
    it(`search "${q}" lists the everyday row first`, async () => {
      const rows = await searchFoods(db, q, { limit: 5 })
      expect(rows[0]!.name).toMatch(first)
    })
  }

  it('search lists alternatives even when resolution would auto-accept', async () => {
    const rows = await searchFoods(db, 'milk')
    expect(rows.length).toBeGreaterThan(3)
    expect(rows[0]!.name).toMatch(/^Milk/)
    expect(rows.some((r) => /nonfat|skim|reduced fat|lowfat/i.test(r.name))).toBe(true)
  })
})
