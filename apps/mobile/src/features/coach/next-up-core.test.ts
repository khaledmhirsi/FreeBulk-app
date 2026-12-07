import { describe, expect, it } from 'vitest'
import { closesText } from './format'
import { estimateMealsLeft, nextUp, rankCandidates, type Candidate, type Macros, type NextUpInput } from './next-up-core'

// Synthetic candidates: shapes, not foods. Real macros come from the corpus (fast-meals.test.ts).
const c = (key: string, source: Candidate['source'], kcal: number, protein_g: number): Candidate => ({
  key,
  source,
  name: key,
  macros: { kcal, protein_g, carbs_g: 0, fat_g: 0 },
})

const LIBRARY = [
  c('lean-shake', 'fast', 220, 36),
  c('lean-plate', 'fast', 270, 40),
  c('bowl', 'fast', 660, 48),
  c('gainer', 'fast', 1050, 66),
  c('snack', 'fast', 430, 18),
]

const left = (kcal: number, protein_g: number): Macros => ({ kcal, protein_g, carbs_g: 0, fat_g: 0 })

const base: NextUpInput = {
  remaining: left(900, 62),
  // 128 g protein a day: 32 g a meal over the default four meals.
  target: left(2800, 128),
  hour: 13,
  usualSlots: ['breakfast', 'lunch', 'dinner'],
  loggedSlotsToday: ['breakfast'],
  goal: 'gain',
  candidates: LIBRARY,
}

describe('estimateMealsLeft', () => {
  it('counts usual slots from now on that have nothing logged', () => {
    expect(estimateMealsLeft({ hour: 8, usualSlots: ['breakfast', 'lunch', 'dinner'], loggedSlotsToday: [] })).toBe(3)
    expect(estimateMealsLeft({ hour: 13, usualSlots: ['breakfast', 'lunch', 'dinner'], loggedSlotsToday: ['breakfast'] })).toBe(2)
    expect(estimateMealsLeft({ hour: 13, usualSlots: ['breakfast', 'lunch', 'dinner', 'snack'], loggedSlotsToday: ['lunch'] })).toBe(2)
  })

  it('a skipped earlier slot is gone, and there is always one meal left', () => {
    expect(estimateMealsLeft({ hour: 17, usualSlots: ['breakfast', 'lunch', 'dinner'], loggedSlotsToday: [] })).toBe(1)
    expect(estimateMealsLeft({ hour: 22, usualSlots: ['breakfast', 'lunch', 'dinner'], loggedSlotsToday: ['dinner'] })).toBe(1)
  })

  it('falls back to three meals a day with no history', () => {
    expect(estimateMealsLeft({ hour: 8, usualSlots: [], loggedSlotsToday: [] })).toBe(3)
  })
})

describe('nextUp', () => {
  it('writes the coaching sentence from the gap and the meals left', () => {
    const out = nextUp(base)
    expect(out.status).toBe('open')
    expect(out.mealsLeft).toBe(2)
    expect(out.sentence).toBe('You still need 62 g protein and 900 kcal. Two meals left, so aim for about 30 g each.')
    expect(out.suggestions.length).toBeGreaterThan(0)
    expect(out.suggestions.length).toBeLessThanOrEqual(3)
  })

  it('gain goal late in the day: one meal left, so the top pick closes protein AND most of the calories', () => {
    const out = nextUp({
      ...base,
      hour: 21,
      loggedSlotsToday: ['breakfast', 'lunch', 'dinner'],
      remaining: left(1100, 55),
    })
    expect(out.mealsLeft).toBe(1)
    const top = out.suggestions[0]!
    expect(top.adds.protein_g).toBeGreaterThanOrEqual(55)
    // Undershooting calories is the thing to avoid on a bulk.
    expect(top.adds.kcal).toBeGreaterThanOrEqual(1100 * 0.9)
    expect(out.sentence).toContain('One meal left')
    // The low-calorie options still close protein but rank below the one that also feeds the bulk.
    const lean = out.suggestions.find((s) => s.candidate.key === 'lean-shake')
    if (lean) expect(lean.score).toBeLessThan(top.score)
  })

  it('gain goal: going a little past the protein need is not penalised', () => {
    const big = c('big', 'fast', 500, 44) // under 1.4 times the 32 g dose
    const exact = c('exact', 'fast', 500, 32) // the per-meal dose: 128 g over four meals
    const [a, b] = rankCandidates({ ...base, remaining: left(1000, 62), candidates: [big, exact] })
    expect(a!.score).toBeCloseTo(b!.score)
  })

  it('lose goal with little calorie room: nothing suggested takes the day over its calories', () => {
    const out = nextUp({ ...base, goal: 'lose', hour: 19, loggedSlotsToday: ['breakfast', 'lunch'], remaining: left(200, 45) })
    expect(out.suggestions.length).toBeGreaterThan(0)
    for (const s of out.suggestions) expect(s.adds.kcal).toBeLessThanOrEqual(200)
    // Half portions of the lean options are what fits.
    expect(out.suggestions.every((s) => s.multiplier === 0.5)).toBe(true)
    expect(out.suggestions.map((s) => s.candidate.key)).not.toContain('gainer')
    expect(out.sentence).toBe('You still need 45 g protein and have 200 kcal left. One meal left, so aim for about 45 g in it.')
  })

  it('lose goal with no room at all: suggests nothing and does not scold', () => {
    const out = nextUp({ ...base, goal: 'lose', remaining: left(-50, 40) })
    expect(out.status).toBe('open')
    expect(out.suggestions).toEqual([])
    expect(out.sentence).toMatch(/That's fine/)
    expect(out.sentence).toContain('Tomorrow, start with a protein-first meal.')
    expect(out.sentence).not.toMatch(/miss|fail|over|bad|ahead/i)
  })

  it('already hit: says so warmly and suggests nothing', () => {
    const gain = nextUp({ ...base, remaining: left(0, 0) })
    expect(gain.status).toBe('on-target')
    expect(gain.suggestions).toEqual([])
    expect(gain.sentence).toMatch(/on target.*Nice work/)

    // Within the ranking tolerance but still showing on Home: nothing to suggest, and not called on target.
    const close = nextUp({ ...base, remaining: left(40, 2) })
    expect(close.status).toBe('open')
    expect(close.suggestions).toEqual([])
    expect(close.sentence).toBe('Today is nearly done: 2 g protein and 40 kcal to go.')

    // Over on a bulk is the success state, not a problem.
    expect(nextUp({ ...base, remaining: left(-300, -20) }).status).toBe('on-target')
    // On a cut, calories left over are not a gap: protein done is done.
    const lose = nextUp({ ...base, goal: 'lose', remaining: left(400, 0) })
    expect(lose.status).toBe('on-target')
    expect(lose.suggestions).toEqual([])
  })

  it('gain with protein done but calories short keeps suggesting, ranked by calories', () => {
    const out = nextUp({ ...base, hour: 20, loggedSlotsToday: ['breakfast', 'lunch'], remaining: left(700, 0) })
    expect(out.status).toBe('open')
    expect(out.sentence).toBe('Protein is done. You still need 700 kcal. One meal left to get there.')
    expect(out.suggestions[0]!.candidate.key).toBe('bowl')
  })

  it('no data: no goal means no sentence and no suggestions; no candidates still gets the sentence', () => {
    const noGoal = nextUp({ ...base, remaining: null, target: null })
    expect(noGoal).toMatchObject({ status: 'no-data', sentence: '', suggestions: [] })

    const empty = nextUp({ ...base, candidates: [] })
    expect(empty.suggestions).toEqual([])
    expect(empty.sentence).toContain('You still need 62 g protein')
  })

  it("prefers the user's own meals on a tie, and picks portions in half steps", () => {
    const saved = c('my-usual', 'saved', 660, 48)
    const out = nextUp({ ...base, candidates: [...LIBRARY, saved] })
    const keys = out.suggestions.map((s) => s.candidate.key)
    expect(keys.indexOf('my-usual')).toBeLessThan(keys.indexOf('bowl') === -1 ? Infinity : keys.indexOf('bowl'))
    for (const s of out.suggestions) expect([0.5, 1, 1.5, 2]).toContain(s.multiplier)
  })

  it('lose goal, protein done but far under calories: says how much is left to eat and keeps suggesting, with no praise', () => {
    const cut = { ...base, goal: 'lose' as const, target: left(2000, 150), hour: 19, loggedSlotsToday: ['breakfast', 'lunch'] }
    const out = nextUp({ ...cut, remaining: left(1130, 0) }) // more than 40% of 2,000 still uneaten
    expect(out.status).toBe('open')
    expect(out.sentence).toBe('Protein is done. You still have about 1,150 kcal to eat today.')
    expect(out.sentence).not.toMatch(/nice|on target|well done/i)
    expect(out.suggestions.length).toBeGreaterThan(0)
    for (const s of out.suggestions) expect(s.adds.kcal).toBeLessThanOrEqual(1130)
    // The pick closes a real part of the calorie gap rather than a token snack.
    expect(out.suggestions[0]!.adds.kcal).toBeGreaterThanOrEqual(1130 * 0.75)

    // At 40% or less left, protein done is still done.
    const fine = nextUp({ ...cut, remaining: left(800, 0) })
    expect(fine.status).toBe('on-target')
    expect(fine.suggestions).toEqual([])
  })

  it('calories small next to the protein still open: the lean options lead', () => {
    const lean = (keys: string[]) => keys.slice(0, 2).sort()
    const late = { ...base, hour: 19, loggedSlotsToday: ['breakfast', 'lunch'] }

    // Calories covered, 60 g protein open. A capped calorie cost once tied the gainer with the lean plate here.
    const covered = nextUp({ ...late, remaining: left(-20, 60) })
    expect(covered.sentence).toContain('keep it lean')
    expect(lean(covered.suggestions.map((s) => s.candidate.key))).toEqual(['lean-plate', 'lean-shake'])
    expect(covered.suggestions.map((s) => s.candidate.key)).not.toContain('gainer')

    // A little calorie room, a lot of protein: same answer.
    const tight = nextUp({ ...late, remaining: left(250, 70) })
    expect(lean(tight.suggestions.map((s) => s.candidate.key))).toEqual(['lean-plate', 'lean-shake'])

    // Over calories on a bulk with protein open: still lean first, never the biggest thing in the library.
    const over = rankCandidates({ ...late, remaining: left(-200, 50) })
    expect(lean(over.map((s) => s.candidate.key))).toEqual(['lean-plate', 'lean-shake'])
    expect(over.findIndex((s) => s.candidate.key === 'gainer')).toBeGreaterThan(1)
  })

  it('prefers own meals, then pinned library meals, then the rest, without lifting a poor fit', () => {
    const twin = (key: string, source: Candidate['source'], pinned = false): Candidate => ({ ...c(key, source, 450, 31), pinned })
    const order = (candidates: Candidate[]) => rankCandidates({ ...base, candidates }).map((s) => s.candidate.key)

    // Same macros, so the same fit: preference alone decides.
    expect(order([twin('a-library', 'fast'), twin('z-pinned', 'fast', true), twin('m-saved', 'saved'), twin('n-recent', 'recent')])).toEqual([
      'm-saved',
      'n-recent',
      'z-pinned',
      'a-library',
    ])

    // A pin beats a slightly better library fit...
    expect(order([c('closer', 'fast', 450, 31), { ...c('pinned', 'fast', 400, 29), pinned: true }])[0]).toBe('pinned')
    // ...but not one that closes far more of the gap.
    expect(order([c('bowl', 'fast', 450, 31), { ...c('pinned-snack', 'fast', 430, 12), pinned: true }])[0]).toBe('bowl')
  })
})

describe('protein nearly there', () => {
  const twoLeft = { ...base, hour: 13, loggedSlotsToday: ['breakfast'] }

  it('a few grams of protein left but calories open: guides by calories, not a 5 g per-meal number', () => {
    const out = nextUp({ ...twoLeft, remaining: left(727, 7) })
    expect(out.sentence).toBe('Protein is nearly there. 727 kcal to go, about 360 at each of 2 meals.')
    const one = nextUp({ ...twoLeft, hour: 19, loggedSlotsToday: ['breakfast', 'lunch'], remaining: left(727, 7) })
    expect(one.sentence).toBe('Protein is nearly there. 727 kcal to go in your last meal.')
  })

  it('both small: the day is nearly done', () => {
    expect(nextUp({ ...twoLeft, remaining: left(150, 7) }).sentence).toBe('Today is nearly done: 7 g protein and 150 kcal to go.')
    expect(nextUp({ ...twoLeft, remaining: left(-60, 8) }).sentence).toBe('Today is nearly done: 8 g protein to go.')
    // A gain's 60 kcal still shows on Home as "60 kcal to go", so the sentence names it.
    expect(nextUp({ ...twoLeft, remaining: left(60, 8) }).sentence).toBe('Today is nearly done: 8 g protein and 60 kcal to go.')
  })

  it('lose goal: nearly there names the room left rather than pushing calories', () => {
    const cut = { ...twoLeft, goal: 'lose' as const, target: left(2000, 150) }
    expect(nextUp({ ...cut, remaining: left(600, 9) }).sentence).toBe('Protein is nearly there: 9 g to go, with 600 kcal of room today.')
    // Far under on a cut keeps its own branch.
    expect(nextUp({ ...cut, remaining: left(1130, 0) }).sentence).toBe('Protein is done. You still have about 1,150 kcal to eat today.')
  })

  it('a real gap split thin is one meal, not a per-meal sliver under 15 g', () => {
    const three = { ...base, hour: 8, loggedSlotsToday: [] as string[] }
    expect(nextUp({ ...three, remaining: left(900, 30) }).sentence).toBe(
      'You still need 30 g protein and 900 kcal. One meal with about 30 g covers it.',
    )
  })
})

describe('suggestion size', () => {
  // Real corpus macros for "Steak, egg and cheese bagel" (out-steak-egg-bagel): 716 kcal, 41 g protein a portion.
  const bagel = c('out-steak-egg-bagel', 'fast', 716, 41)
  const steakPotato = c('out-steak-potato', 'fast', 485, 54)
  // Gain, two meals left, a big protein gap: the double bagel (1,433 kcal) once won here.
  const day = { ...base, remaining: left(1900, 140) }

  it('never offers more than a meal should carry today, with modest headroom', () => {
    const [top] = rankCandidates({ ...day, candidates: [bagel] })
    expect(top!.adds.kcal).toBeLessThanOrEqual(1900 / 2 + 250)
    expect(top!.multiplier).toBeLessThan(2)
  })

  it('prefers a better-fitting meal at a normal portion over a large portion of a dense one', () => {
    const [top] = rankCandidates({ ...day, remaining: left(1300, 110), candidates: [bagel, steakPotato] })
    expect(top!.candidate.key).toBe('out-steak-potato')
    expect(top!.adds.kcal).toBeLessThanOrEqual(1300 / 2 + 250)
  })

  it('a cut never goes past the calories left, and a small calorie share still leaves a lean option', () => {
    for (const s of rankCandidates({ ...day, goal: 'lose', remaining: left(300, 60) })) expect(s.adds.kcal).toBeLessThanOrEqual(300)
    const lean = rankCandidates({ ...day, remaining: left(150, 50) })
    expect(lean.map((s) => s.candidate.key)).toContain('lean-shake')
  })
})

describe('believable dose', () => {
  it('floors the meals left by the clock: three before 11:00, two before 16:00, one after 20:00', () => {
    const one = { usualSlots: ['breakfast', 'lunch'], loggedSlotsToday: ['breakfast'] }
    expect(estimateMealsLeft({ ...one, hour: 9 })).toBe(3)
    expect(estimateMealsLeft({ ...one, hour: 11 })).toBe(2)
    expect(estimateMealsLeft({ ...one, hour: 15 })).toBe(2)
    expect(estimateMealsLeft({ ...one, hour: 21 })).toBe(1)
  })

  // Screenshot at 11:04: 125 g and 2,250 kcal left, one usual slot unlogged. It said "One meal left, aim for 125 g" and offered a 2,251 kcal double.
  const lateMorning: NextUpInput = {
    ...base,
    hour: 11,
    usualSlots: ['breakfast', 'lunch'],
    loggedSlotsToday: ['breakfast'],
    remaining: left(2250, 125),
    target: left(3000, 160),
    candidates: [...LIBRARY, c('double-gainer', 'fast', 2251, 148)],
  }

  it('screenshot 11:04: more than two meals can carry, said kindly, with no suggestion past the ceilings', () => {
    const out = nextUp({ ...lateMorning, bodyWeightKg: 80 })
    expect(out.mealsLeft).toBe(2)
    expect(out.sentence).toBe(
      "125 g protein and 2,250 kcal to go. That is more than two meals' worth, so get what you can: about 45 g at each meal, and a shake or snack between.",
    )
    expect(out.suggestions.length).toBeGreaterThan(0)
    for (const s of out.suggestions) {
      expect(s.adds.kcal).toBeLessThanOrEqual(1200)
      expect(s.adds.protein_g).toBeLessThanOrEqual(0.55 * 80 * 1.4)
    }
  })

  it('screenshot 11:04 without a body weight: caps the dose at 60 g', () => {
    const out = nextUp(lateMorning)
    expect(out.sentence).toContain('about 60 g at each meal')
    for (const s of out.suggestions) expect(s.adds.kcal).toBeLessThanOrEqual(1200)
  })

  it('a cut never gets a suggestion above 900 kcal', () => {
    for (const s of rankCandidates({ ...lateMorning, goal: 'lose' })) expect(s.adds.kcal).toBeLessThanOrEqual(900)
  })

  // Screenshot mid-day: the sentence said "about 30 g each" while the rows offered +52, +66 and +64 g.
  it('screenshot mid-day: the rows sit near the dose the sentence states', () => {
    const out = nextUp({ ...base, remaining: left(1900, 62) })
    expect(out.sentence).toBe('You still need 62 g protein and 1,900 kcal. Two meals left, so aim for about 30 g each.')
    expect(out.suggestions.length).toBeGreaterThan(0)
    for (const s of out.suggestions) {
      expect(s.adds.protein_g).toBeLessThanOrEqual(30 * 1.4 + 3)
      expect(s.adds.protein_g).toBeGreaterThanOrEqual(30 * 0.6)
      expect(s.adds.kcal).toBeLessThanOrEqual(1200)
    }
  })

  it('falls back to bigger portions when nothing fits near the dose', () => {
    const [top] = rankCandidates({ ...base, candidates: [c('only-big', 'fast', 700, 70)] })
    expect(top!.candidate.key).toBe('only-big')
  })
})

describe('closesText', () => {
  it("says what a portion adds toward today's protein gap", () => {
    expect(closesText(38, 62)).toBe("+38 g protein, closes 61% of what's left")
    expect(closesText(61, 62)).toBe("+61 g protein, closes 98% of what's left")
    // Never "100%" on every row: a portion that covers the gap says so.
    expect(closesText(80, 62)).toBe("+80 g protein, covers the rest of today's protein")
    expect(closesText(62, 62)).toBe("+62 g protein, covers the rest of today's protein")
    expect(closesText(38, 0)).toBe('')
    // Within the tolerance protein counts as done, as on the Next Up card.
    expect(closesText(38, 4)).toBe('')
    expect(closesText(38, null)).toBe('')
  })
})
