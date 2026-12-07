import type { DbAdapter } from '@nutai/db-adapter'
import {
  ADAPTIVE_MIN_DAYS_BETWEEN_CHANGES,
  TARGET_CHANGE_THRESHOLD_KCAL,
  adaptiveTarget,
  carbsRemainder,
  computeMacros,
  computeTrend,
  isDayCompleteEnough,
  safeFloor,
  trendSlopeLbPerWeek,
  updateAdaptiveTdee,
  type Goal,
  type Sex,
} from '@nutai/goals'
import { localDate } from './date-utils'
import { dayTotalsCore } from './today-core'

/**
 * The adaptive-TDEE loop, DB-only (ZERO React Native imports, tested under Node).
 *
 * Three rules the first version broke:
 *   1. It learns EXPENDITURE and keeps the user's planned offset — a cut stays a cut.
 *   2. It learns at most once per local day, however often Home is opened.
 *      (It ran on every Home load, bumping the gain counter and the target each time.)
 *   3. It changes the target at most weekly, and only by >= 75 kcal.
 */

export interface AdaptiveOutcome {
  ran: boolean
  reason: string
  previousKcal?: number
  newKcal?: number
  surfaced?: boolean
  explanation?: string
  /** True when this is today's earlier outcome read back, not a run: nothing was written this time. */
  repeated?: boolean
}

const DAY_MS = 86_400_000

interface GoalRow {
  id: number
  effective_from: number
  goal_type: string
  target_kcal: number
  target_raw_kcal: number
  protein_g: number
  fat_g: number
  bmr: number
  tdee: number
  adaptive: number
}

async function getSetting(h: DbAdapter, key: string): Promise<string | null> {
  return (await h.get<{ value: string }>('SELECT value FROM settings WHERE key = ?', [key]))?.value ?? null
}

async function putSetting(h: DbAdapter, key: string, value: string): Promise<void> {
  await h.run('INSERT OR REPLACE INTO settings (key, value) VALUES (?,?)', [key, value])
}

/**
 * Where the current plan starts: the latest plan row, or failing one the earliest
 * row of the trailing run of the current goal type (a phase change is a new plan), and within it the earliest
 * row of the trailing run at the current target (a protein-only edit is a new
 * row with the same target, and must not restart the weekly clock).
 */
async function planStarts(h: DbAdapter, current: GoalRow): Promise<{ phaseFrom: number; targetFrom: number }> {
  const rows = await h.all<{ effective_from: number; goal_type: string; target_kcal: number; rate_lb_per_week: number | null }>(
    'SELECT effective_from, goal_type, target_kcal, rate_lb_per_week FROM goals ORDER BY effective_from DESC, id DESC',
  )
  let phaseFrom = current.effective_from
  let targetFrom = current.effective_from
  let sameTarget = true
  for (const r of rows) {
    if (r.goal_type !== current.goal_type) break
    phaseFrom = r.effective_from
    sameTarget &&= r.target_kcal === current.target_kcal
    if (sameTarget) targetFrom = r.effective_from
    // A plan row (onboarding or Change Goal, the only rows with a pace) starts the
    // phase, even when the goal type is unchanged (the rule currentPhaseCore uses).
    if (r.rate_lb_per_week != null) break
  }
  return { phaseFrom, targetFrom }
}

/**
 * The plan's offset (targetRaw − tdee), read from the row that STARTED the
 * current adaptive run: the earliest adaptive row of the current phase since the
 * last hand-set target. Later adaptive rows are the loop's own output and — for
 * rows written by the first version — do not carry a trustworthy offset. An
 * earlier phase of the same type (gain, lose, gain) is a different plan.
 */
async function plannedOffset(h: DbAdapter, current: GoalRow, phaseFrom: number): Promise<number> {
  // The phase's plan row (onboarding or Change Goal) holds the offset the user chose. A hand
  // edit or an "Adapt My Calorie Target" toggle after it stores no pace and is not a plan.
  const plan = await h.get<{ target_raw_kcal: number; tdee: number }>(
    `SELECT target_raw_kcal, tdee FROM goals WHERE rate_lb_per_week IS NOT NULL AND effective_from >= ?
     ORDER BY effective_from DESC, id DESC LIMIT 1`,
    [phaseFrom],
  )
  if (plan) return plan.target_raw_kcal - plan.tdee
  // Older data without a plan row: the row that started the adaptive run.
  const manual = await h.get<{ effective_from: number }>(
    'SELECT effective_from FROM goals WHERE adaptive = 0 ORDER BY effective_from DESC LIMIT 1',
  )
  const origin = await h.get<{ target_raw_kcal: number; tdee: number }>(
    `SELECT target_raw_kcal, tdee FROM goals
     WHERE adaptive = 1 AND goal_type = ? AND effective_from >= ?
     ORDER BY effective_from ASC, id ASC LIMIT 1`,
    [current.goal_type, Math.max(manual?.effective_from ?? 0, phaseFrom)],
  )
  return origin ? origin.target_raw_kcal - origin.tdee : current.target_raw_kcal - current.tdee
}

export async function runAdaptiveCore(h: DbAdapter, now: number): Promise<AdaptiveOutcome> {
  const goal = await h.get<GoalRow>('SELECT * FROM goals ORDER BY effective_from DESC, id DESC LIMIT 1')
  if (!goal) return { ran: false, reason: 'No goal set yet.' }
  if (goal.adaptive !== 1) return { ran: false, reason: 'Adaptive targets are off: you set this target by hand.' }

  const today = localDate(now)
  if ((await getSetting(h, 'adaptive.lastDate')) === today) {
    // Learn once a day, but keep telling the user what today's check found —
    // Home shows this outcome as the line under the target.
    try {
      const last = JSON.parse((await getSetting(h, 'adaptive.lastOutcome')) ?? '') as AdaptiveOutcome
      if (last && typeof last.reason === 'string') return { ...last, repeated: true }
    } catch {
      /* fall through */
    }
    return { ran: false, reason: 'Adapting from your own trend and intake.' }
  }

  const weights = await h.all<{ local_date: string; weight_kg: number }>(
    'SELECT local_date, weight_kg FROM weight_entries ORDER BY local_date ASC',
  )
  const points = weights.map((r) => ({
    day: Math.floor(Date.parse(`${r.local_date}T00:00:00Z`) / DAY_MS),
    weightKg: r.weight_kg,
  }))
  if (points.length < 5) {
    return { ran: false, reason: `Needs about ${5 - points.length} more weigh-ins before the trend means anything.` }
  }
  const slope = trendSlopeLbPerWeek(computeTrend(points))
  if (slope == null) return { ran: false, reason: 'Not enough spread in your weigh-ins yet.' }

  const days = await h.all<{ local_date: string }>(
    'SELECT DISTINCT local_date FROM meals WHERE local_date < ? ORDER BY local_date DESC LIMIT 21',
    // Today is never admitted: it is not over, so it is always under-logged.
    [today],
  )
  let sum = 0
  let admitted = 0
  for (const d of days) {
    const t = await dayTotalsCore(h, d.local_date)
    if (!isDayCompleteEnough({ mealCount: t.mealCount, distinctSlotCount: t.distinctSlots, hasQueuedEntries: t.pendingCount > 0 })) {
      continue
    }
    sum += t.kcal
    admitted++
  }
  if (admitted < 5) {
    return { ran: false, reason: `Needs about ${5 - admitted} more fully-logged days before adjusting your target.` }
  }

  // ---- Learn (at most once a day) -------------------------------------------
  const updateCount = Number((await getSetting(h, 'adaptive.updateCount')) ?? '0') || 0
  const estimate = Number(await getSetting(h, 'adaptive.tdeeEstimate')) || goal.tdee
  const result = updateAdaptiveTdee({
    currentTdee: estimate,
    avgDailyIntakeKcal: sum / admitted,
    trendSlopeLbPerWeek: slope,
    updateCount,
  })
  await putSetting(h, 'adaptive.tdeeEstimate', String(result.newTdee))
  await putSetting(h, 'adaptive.updateCount', String(updateCount + 1))
  await putSetting(h, 'adaptive.lastDate', today)

  // ---- Decide whether the TARGET changes (at most weekly, >= 75 kcal) ---------
  const profile = await h.get<{ sex: string | null; height_cm: number | null }>('SELECT sex, height_cm FROM user_profile WHERE id = 1')
  const sex: Sex = profile?.sex === 'male' || profile?.sex === 'female' ? profile.sex : 'unspecified'
  const starts = await planStarts(h, goal)
  const next = adaptiveTarget({
    tdee: result.newTdee,
    plannedOffsetKcal: await plannedOffset(h, goal, starts.phaseFrom),
    floorKcal: safeFloor(sex, goal.bmr),
  })

  const change = next.target - goal.target_kcal
  const tooSoon = now - starts.targetFrom < ADAPTIVE_MIN_DAYS_BETWEEN_CHANGES * DAY_MS
  if (Math.abs(change) < TARGET_CHANGE_THRESHOLD_KCAL || tooSoon) {
    return remember(h, {
      ran: true,
      reason: tooSoon ? 'Learning from your logs. Your target can change once a week at most.' : 'Your target is still right: no change worth showing.',
      previousKcal: goal.target_kcal,
      newKcal: goal.target_kcal,
      surfaced: false,
    })
  }

  // Keep the protein and fat the user chose (Edit Goals keeps adaptive on for a
  // g/kg preset); only carbs absorb the change, unless they no longer fit.
  const keptFits = 4 * Math.round(goal.protein_g) + 9 * Math.round(goal.fat_g) <= Math.round(next.target)
  const macros = keptFits
    ? { protein_g: goal.protein_g, fat_g: goal.fat_g, carbs_g: carbsRemainder(next.target, goal.protein_g, goal.fat_g) }
    : computeMacros(next.target, points[points.length - 1]!.weightKg, goal.goal_type as Goal, profile?.height_cm)
  await h.run(
    `INSERT INTO goals
       (effective_from, goal_type, rate_lb_per_week, target_kcal, target_raw_kcal,
        floor_applied, protein_g, fat_g, carbs_g, bmr, tdee, adaptive)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,1)`,
    [now, goal.goal_type, null, next.target, next.targetRaw, next.floorApplied ? 1 : 0,
      macros.protein_g, macros.fat_g, macros.carbs_g, goal.bmr, result.newTdee],
  )

  return remember(h, {
    ran: true,
    reason: 'Target updated.',
    previousKcal: goal.target_kcal,
    newKcal: next.target,
    surfaced: true,
    explanation: result.explanation,
  })
}

async function remember(h: DbAdapter, outcome: AdaptiveOutcome): Promise<AdaptiveOutcome> {
  await putSetting(h, 'adaptive.lastOutcome', JSON.stringify(outcome))
  return outcome
}
