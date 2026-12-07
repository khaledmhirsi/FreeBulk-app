type Targets = { targetKcal: number; protein_g: number; fat_g: number }

/**
 * Plan and Targets keeps the goal fresh (the adapt switch on the same page writes a new row), but the
 * typed fields reset only when the saved numbers they show actually moved: a new phase or a weekly
 * adapt, never the switch alone, which would wipe what is being typed.
 */
export function targetsMoved(shown: Targets | null, next: Targets): boolean {
  if (!shown) return true
  const r = Math.round
  return r(shown.targetKcal) !== r(next.targetKcal) || r(shown.protein_g) !== r(next.protein_g) || r(shown.fat_g) !== r(next.fat_g)
}

/**
 * Whether the typed numbers differ from the saved ones (the fields show them rounded). Save needs an
 * edit: an untouched Save would still write a new goals row and drop the floor note and the pace.
 */
export function targetsEdited(saved: Targets | null, typed: { kcal: number; protein: number; fat: number }): boolean {
  if (!saved) return false
  const r = Math.round
  return typed.kcal !== r(saved.targetKcal) || typed.protein !== r(saved.protein_g) || typed.fat !== r(saved.fat_g)
}
