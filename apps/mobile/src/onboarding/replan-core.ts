import type { DbAdapter } from '@nutai/db-adapter'
import {
  adaptiveTarget,
  carbsRemainder,
  computeCalorieTarget,
  computeMacros,
  LB_PER_KG,
  recommendedRateBand,
  type ActivityLevel,
  type Goal,
  type MacroTargets,
  type Sex,
  type TrainingExperience,
} from '@nutai/goals'
import { deficitGuard, GOAL_WEIGHT_THRESHOLD_LB, MINOR_NOTE, UNDERWEIGHT_NOTE, type DeficitGuard } from './plan-core'
import { ageFrom } from './store'

/**
 * Change Goal: start a new phase (bulk, cut, maintain) without touching the log.
 * Pure maths plus the DB writes, no React Native, tested under Node.
 *
 * A phase change is a NEW goals row from now on. Old rows stay, so every past
 * day still reads against the goal that was in force that day.
 */

export interface PacePreset {
  /** Unsigned % of body weight per week. */
  pct: number
}

/** Low, middle and high of the recommended band. A 0 %/week gain is not a gain, so it is left out. */
export function pacePresets(goal: Goal, experience: TrainingExperience): PacePreset[] {
  if (goal === 'maintain') return [{ pct: 0 }]
  const band = recommendedRateBand(goal, experience)
  const lo = Math.min(Math.abs(band.lowPct), Math.abs(band.highPct))
  const hi = Math.max(Math.abs(band.lowPct), Math.abs(band.highPct))
  return [...new Set([lo, (lo + hi) / 2, hi])].filter((p) => p > 0).map((pct) => ({ pct }))
}

export interface PaceChoice {
  pct: number
  /** The pace the phase in force was started with, offered because no preset matches it. */
  current: boolean
}

/**
 * The pace list Change Goal shows and the one it opens on. On the goal in force
 * it opens on the current phase's pace: the matching preset, or that pace added
 * as its own "Current" option. Otherwise (another goal, or no stored pace) the
 * middle preset.
 */
export function paceChoices(
  goal: Goal,
  experience: TrainingExperience,
  current: { goalType: Goal; pct: number | null } | null,
): { options: PaceChoice[]; initial: number } {
  const options: PaceChoice[] = pacePresets(goal, experience).map((p) => ({ pct: p.pct, current: false }))
  const middle = options[Math.floor((options.length - 1) / 2)]?.pct ?? 0
  const pct = current && current.goalType === goal && goal !== 'maintain' ? current.pct : null
  if (pct == null || !(pct > 0)) return { options, initial: middle }
  const match = options.find((o) => Math.abs(o.pct - pct) < 0.01)
  if (match) return { options, initial: match.pct }
  return { options: [...options, { pct, current: true }].sort((a, b) => a.pct - b.pct), initial: pct }
}

/** Below or above this is not a goal weight, only a number half-typed ("6" on the way to "60"). */
const PLAUSIBLE_KG = { min: 30, max: 300 }

/**
 * The goal weight a typed field means, or null. Same rule as onboarding: one
 * the wrong way, or within 2 lb, is not a target. An empty field clears it.
 */
export function parseGoalWeight(text: string, imperial: boolean, weightKg: number, goal: Goal): number | null {
  if (goal === 'maintain') return null
  const v = Number.parseFloat(text.replace(',', '.'))
  if (!Number.isFinite(v)) return null
  const kg = imperial ? v / LB_PER_KG : v
  if (kg < PLAUSIBLE_KG.min || kg > PLAUSIBLE_KG.max) return null
  const towardLb = (kg - weightKg) * LB_PER_KG * (goal === 'gain' ? 1 : -1)
  return towardLb >= GOAL_WEIGHT_THRESHOLD_LB ? kg : null
}

export interface ReplanInputs {
  sex: Sex
  birthYear: number | null
  birthMonth?: number | null
  birthDay?: number | null
  heightCm: number | null
  weightKg: number
  activity: ActivityLevel
  /** The goal chosen. Not always the one set: see `deficitWithheld`. */
  goal: Goal
  /** Unsigned % of body weight per week, from `pacePresets`. */
  pctPerWeek: number
  goalWeightKg: number | null
  /** Keep today's protein grams (same weight, so the same g/kg) instead of the goal's default. */
  keepProtein_g: number | null
  /** Expenditure the adaptive loop learned, from `learnedTdeeCore`. */
  learnedTdee: number | null
  nowMs: number
}

export interface Replan {
  goal: Goal
  rateLbPerWeek: number
  target: number
  targetRaw: number
  floorApplied: boolean
  floorExplanation: string | null
  bmr: number
  tdee: number
  tdeeSource: 'learned' | 'formula'
  macros: MacroTargets
  deficitWithheld: DeficitGuard
  /** The calm note for a withheld deficit, the same words onboarding uses. */
  note: string | null
  goalWeightKg: number | null
  /** Always true: a new phase is a fresh, formula-computed plan, so adapting starts on even after a hand edit. */
  adaptive: boolean
}

export function replan(i: ReplanInputs): Replan {
  const guard =
    i.goal === 'lose'
      ? deficitGuard({
          birthYear: i.birthYear,
          birthMonth: i.birthMonth ?? null,
          birthDay: i.birthDay ?? null,
          nowMs: i.nowMs,
          weightKg: Math.min(i.weightKg, i.goalWeightKg ?? i.weightKg),
          heightCm: i.heightCm,
        })
      : false
  const goal: Goal = guard ? 'maintain' : i.goal
  const rateLbPerWeek = goal === 'maintain' ? 0 : (i.pctPerWeek / 100) * i.weightKg * LB_PER_KG

  const formula = computeCalorieTarget({
    sex: i.sex,
    weightKg: i.weightKg,
    // Same fallback as onboarding when no height was given.
    heightCm: i.heightCm ?? 170,
    ageYears: ageFrom({ birthYear: i.birthYear, birthMonth: i.birthMonth ?? null, birthDay: i.birthDay ?? null }, i.nowMs),
    activity: i.activity,
    goal,
    rateLbPerWeek,
  })
  const learned = i.learnedTdee != null && i.learnedTdee > 0 ? i.learnedTdee : null
  const tdee = learned ?? formula.tdee
  const t = adaptiveTarget({ tdee, plannedOffsetKcal: formula.targetRaw - formula.tdee, floorKcal: formula.floor })

  const base = computeMacros(t.target, i.weightKg, goal, i.heightCm)
  const protein_g = i.keepProtein_g != null ? Math.round(i.keepProtein_g) : base.protein_g
  const carbs_g = carbsRemainder(t.target, protein_g, base.fat_g)

  return {
    goal,
    rateLbPerWeek,
    target: t.target,
    targetRaw: t.targetRaw,
    floorApplied: t.floorApplied,
    floorExplanation: t.floorApplied
      ? `Your target would have been ${Math.round(t.targetRaw)} kcal, but we don't go below ${Math.round(formula.floor)} kcal.`
      : null,
    bmr: formula.bmr,
    tdee,
    tdeeSource: learned != null ? 'learned' : 'formula',
    macros: {
      protein_g,
      fat_g: base.fat_g,
      carbs_g,
      carbsFloored: Math.round(t.target) - 4 * protein_g - 9 * base.fat_g < 0,
      referenceCapped: base.referenceCapped,
    },
    deficitWithheld: guard,
    note: guard === 'minor' ? MINOR_NOTE : guard === 'underweight' ? UNDERWEIGHT_NOTE : null,
    goalWeightKg: goal === 'maintain' ? null : i.goalWeightKg,
    adaptive: true,
  }
}

// ---------------------------------------------------------------------------
// DB
// ---------------------------------------------------------------------------

const CURRENT = 'SELECT * FROM goals ORDER BY effective_from DESC, id DESC LIMIT 1'

/**
 * The adaptive loop's expenditure estimate, or null. Only while the loop is on
 * (a hand-set target stops it, and its estimate goes stale) and has updated at least once.
 */
export async function learnedTdeeCore(h: DbAdapter): Promise<number | null> {
  const current = await h.get<{ adaptive: number }>(CURRENT)
  if (current?.adaptive !== 1) return null
  const get = async (k: string) => (await h.get<{ value: string }>('SELECT value FROM settings WHERE key = ?', [k]))?.value
  const updates = Number(await get('adaptive.updateCount')) || 0
  const estimate = Number(await get('adaptive.tdeeEstimate')) || 0
  return updates >= 1 && estimate > 0 ? estimate : null
}

/**
 * The current phase: its goal type, the pace it was started with, and when.
 * A phase starts at a plan row (onboarding or Change Goal), the only rows that
 * store a pace; adaptive and hand-set rows store none.
 */
export async function currentPhaseCore(
  h: DbAdapter,
): Promise<{ goalType: Goal; rateLbPerWeek: number | null; since: number } | null> {
  const current = await h.get<{ goal_type: string }>(CURRENT)
  if (!current) return null
  const start =
    (await h.get<{ effective_from: number; rate_lb_per_week: number | null }>(
      'SELECT effective_from, rate_lb_per_week FROM goals WHERE rate_lb_per_week IS NOT NULL ORDER BY effective_from DESC, id DESC LIMIT 1',
    )) ??
    (await h.get<{ effective_from: number; rate_lb_per_week: number | null }>(
      'SELECT effective_from, rate_lb_per_week FROM goals ORDER BY effective_from ASC, id ASC LIMIT 1',
    ))
  return start ? { goalType: current.goal_type as Goal, rateLbPerWeek: start.rate_lb_per_week, since: start.effective_from } : null
}

export interface StartedPhase {
  id: number
  previousGoalWeight: string
}

const GOAL_WEIGHT_KEY = 'goal.desiredWeightKg'

/**
 * Append the new phase's row and set the goal weight Progress draws, in one
 * transaction. Returns what Undo needs.
 */
export async function startPhaseCore(h: DbAdapter, p: Replan, now: number): Promise<StartedPhase> {
  return h.transaction(async (tx) => {
    const previousGoalWeight =
      (await tx.get<{ value: string }>('SELECT value FROM settings WHERE key = ?', [GOAL_WEIGHT_KEY]))?.value ?? ''
    const r = await tx.run(
      `INSERT INTO goals
         (effective_from, goal_type, rate_lb_per_week, target_kcal, target_raw_kcal,
          floor_applied, protein_g, fat_g, carbs_g, bmr, tdee, adaptive)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`,
      [now, p.goal, p.rateLbPerWeek, p.target, p.targetRaw, p.floorApplied ? 1 : 0,
        p.macros.protein_g, p.macros.fat_g, p.macros.carbs_g, p.bmr, p.tdee, p.adaptive ? 1 : 0],
    )
    await tx.run('INSERT OR REPLACE INTO settings (key, value) VALUES (?,?)', [
      GOAL_WEIGHT_KEY,
      p.goalWeightKg == null ? '' : String(p.goalWeightKg),
    ])
    return { id: Number(r.lastInsertRowId), previousGoalWeight }
  })
}

/**
 * Undo of `startPhaseCore`: the phase row, plus any adaptive or hand-edit rows
 * written on top of it since (they copy its goal type, and would keep it in force).
 * Plan rows always store a pace, so nothing from an earlier phase matches.
 */
export async function undoPhaseCore(h: DbAdapter, started: StartedPhase): Promise<void> {
  await h.transaction(async (tx) => {
    await tx.run('DELETE FROM goals WHERE id = ? OR (id > ? AND rate_lb_per_week IS NULL)', [started.id, started.id])
    await tx.run('INSERT OR REPLACE INTO settings (key, value) VALUES (?,?)', [GOAL_WEIGHT_KEY, started.previousGoalWeight])
  })
}

/**
 * Profile's "Adapt My Calorie Target": append a copy of the current targets
 * with only the adaptive flag changed (the log is append-only, so past days keep
 * the row they were read against). No pace is stored: a toggle is not a new
 * phase, so the phase keeps its start date and a phase Undo clears it too.
 */
export async function setAdaptiveCore(h: DbAdapter, on: boolean, now: number): Promise<void> {
  await h.run(
    `INSERT INTO goals
       (effective_from, goal_type, rate_lb_per_week, target_kcal, target_raw_kcal,
        floor_applied, protein_g, fat_g, carbs_g, bmr, tdee, adaptive)
     SELECT ?, goal_type, NULL, target_kcal, target_raw_kcal, floor_applied, protein_g, fat_g, carbs_g, bmr, tdee, ?
       FROM goals ORDER BY effective_from DESC, id DESC LIMIT 1`,
    [now, on ? 1 : 0],
  )
}
