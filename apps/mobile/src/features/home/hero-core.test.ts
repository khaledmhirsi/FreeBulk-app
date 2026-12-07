import { describe, expect, it } from 'vitest'
import { budgetNote, heroMeters, proteinMeals } from './hero-core'

const base = { goalType: 'gain', emphasis: 'protein', isToday: true, kcal: 1240.4, targetKcal: 3048, protein_g: 56.2, proteinTarget_g: 168 } as const

describe('heroMeters', () => {
  it('leads with protein and words a gain goal as something to reach', () => {
    const { lead, second } = heroMeters(base)
    expect(lead).toMatchObject({ key: 'protein', eaten: 56, target: 168, caption: '112 g to go', reached: false })
    expect(second).toMatchObject({ key: 'calories', caption: '1,808 kcal to go', reached: false })
    expect(second.spoken).toBe('Calories: 1,240 of 3,048 kilocalories. 1,808 kilocalories to go.')
    expect(lead.spoken).toBe('Protein: 56 of 168 grams. 112 grams to go.')
  })

  it('swaps the two for calories emphasis', () => {
    expect(heroMeters({ ...base, emphasis: 'calories' }).lead.key).toBe('calories')
  })

  it('reaches protein on the rounded gram, and calories only for a gain goal', () => {
    const hit = heroMeters({ ...base, protein_g: 167.6, kcal: 3100 })
    expect(hit.lead).toMatchObject({ reached: true, caption: 'Target reached' })
    expect(hit.second).toMatchObject({ reached: true, caption: 'Target reached' })
    const cut = heroMeters({ ...base, goalType: 'lose', kcal: 3100 })
    expect(cut.second).toMatchObject({ reached: false, caption: '52 kcal over today' })
  })

  it('drops the in-progress wording for a past day, and keeps the success', () => {
    const past = heroMeters({ ...base, isToday: false })
    expect(past.lead).toMatchObject({ caption: '', spoken: 'Protein: 56 of 168 grams.' })
    expect(heroMeters({ ...base, isToday: false, protein_g: 170 }).lead.caption).toBe('Target reached')
  })

  it('has no progress and no success without a target', () => {
    const { lead } = heroMeters({ ...base, proteinTarget_g: 0 })
    expect(lead).toMatchObject({ progress: 0, reached: false })
  })
})

describe('budgetNote', () => {
  const budget = { baseKcal: 2850, rolloverKcal: 200, burnedKcal: 0, burnedAddedKcal: 0, targetKcal: 3050 }
  it('explains a target that is not the usual one', () => {
    expect(budgetNote(budget)).toBe('Target 3,050 kcal = your usual 2,850 + 200 rolled over')
    expect(budgetNote({ ...budget, burnedKcal: 150, burnedAddedKcal: 150, targetKcal: 3200 })).toBe(
      'Target 3,200 kcal = your usual 2,850 + 200 rolled over + 150 burned',
    )
  })
  it('says nothing when the target is the usual one', () => {
    expect(budgetNote({ ...budget, rolloverKcal: 0, targetKcal: 2850 })).toBeNull()
  })
})

describe('proteinMeals', () => {
  const meals = (...g: number[]) => g.map((protein_g) => ({ protein_g }))
  it('counts zero protein meals calmly', () => {
    expect(proteinMeals({ meals: [] })).toMatchObject({ count: 0, target: 4, text: 'Protein meals: 0 of 4' })
  })
  it('counts two of four, and a 12 g snack does not count', () => {
    const r = proteinMeals({ meals: meals(35, 12, 22) })
    expect(r.count).toBe(2)
    expect(r.text).toBe('Protein meals: 2 of 4')
    expect(r.spoken).toBe('Two meals today had at least 20 grams of protein. Aim for about 4 across the day.')
  })
  it('reads 4 of 4 at four and at five', () => {
    expect(proteinMeals({ meals: meals(30, 30, 30, 30) }).text).toBe('Protein meals: 4 of 4')
    const five = proteinMeals({ meals: meals(30, 30, 30, 30, 25) })
    expect(five.count).toBe(5)
    expect(five.text).toBe('Protein meals: 4 of 4')
  })
  it('body weight raises the minimum', () => {
    const r = proteinMeals({ meals: meals(22, 30), bodyWeightKg: 100 })
    expect(r.minimum_g).toBe(25)
    expect(r.count).toBe(1)
    expect(proteinMeals({ meals: meals(22), bodyWeightKg: 60 }).minimum_g).toBe(20)
  })
})
