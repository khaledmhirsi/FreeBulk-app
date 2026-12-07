import { describe, expect, it } from 'vitest'
import { proteinReached } from '@nutai/goals'
import { nextUp } from '../coach/next-up-core'
import { proteinTargetReached } from '../game/quests-core'
import type { DayFact } from '../game/progress-core'
import { kcalBlock, nextLine, proteinBlock } from '../../widgets/snapshot-core'
import { heroMeters } from './hero-core'

/** Every surface that says "protein reached" or "to go" must give the same answer as the shared rule. */
const TARGET = { kcal: 3000, protein_g: 150, carbs_g: 0, fat_g: 0 }

function surfaces(protein_g: number, kcal = 3000) {
  const remaining = { kcal: TARGET.kcal - kcal, protein_g: TARGET.protein_g - protein_g, carbs_g: 0, fat_g: 0 }
  const coach = { remaining, target: TARGET, hour: 20, usualSlots: [], loggedSlotsToday: [], goal: 'gain', candidates: [] } as const
  const hero = heroMeters({ goalType: 'gain', emphasis: 'protein', isToday: true, kcal, targetKcal: TARGET.kcal, protein_g, proteinTarget_g: 150 }).lead
  return {
    hero: hero.reached,
    quest: proteinTargetReached({ protein_g, proteinTarget_g: 150 } as DayFact),
    widget: proteinBlock(protein_g, 150).reached,
    // With calories done, the coach and the widget line are on target exactly when protein is.
    coach: nextUp(coach).status === 'on-target',
    widgetLine: nextLine({ goalType: 'gain', ...coach }) === 'On target for today. Nice work.',
    heroCaption: hero.caption,
    widgetCaption: proteinBlock(protein_g, 150).line,
  }
}

describe('protein reached agrees across Home, quests, widget and coach', () => {
  it.each([
    [146, false, '4 g to go', '4 g protein to go'],
    [149.6, true, 'Target reached', 'Protein target reached'],
    [150, true, 'Target reached', 'Protein target reached'],
    [151, true, 'Target reached', 'Protein target reached'],
  ])('%s of 150 g', (eaten, reached, heroCaption, widgetCaption) => {
    expect(proteinReached(eaten, 150)).toBe(reached)
    expect(surfaces(eaten)).toEqual({ hero: reached, quest: reached, widget: reached, coach: reached, widgetLine: reached, heroCaption, widgetCaption })
  })

  it('never calls a gain day on target while calories are still to go', () => {
    const s = surfaces(150, 2950)
    expect(kcalBlock('gain', 2950, 3000).reached).toBe(false)
    expect(s.coach).toBe(false)
    expect(s.widgetLine).toBe(false)
  })
})
