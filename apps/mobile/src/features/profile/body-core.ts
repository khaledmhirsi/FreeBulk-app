import type { DbAdapter } from '@nutai/db-adapter'
import { LB_PER_KG, type ActivityLevel, type Goal, type Sex, type TrainingExperience } from '@nutai/goals'
import { paceChoices, replan, type Replan } from '../../onboarding/replan-core'
import { heightText } from './rows-core'

/**
 * Profile's Body page: height, sex and birth date. A save recomputes the targets
 * and appends a goals row with no pace, so it never starts a phase (the rule in
 * `currentPhaseCore` and `planStarts`): the phase, its trend and weekly adjusting stay.
 */

export interface Body {
  heightCm: number | null
  sex: Sex
  birthYear: number | null
  birthMonth: number | null
  birthDay: number | null
}

const MONTH_KEY = 'profile.birthMonth'
const DAY_KEY = 'profile.birthDay'
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'] as const
const kcal = (n: number) => Math.round(n).toLocaleString('en-US')

/** Same rule as `birthPartFrom` in repo.ts, which this file cannot import. */
function birthPart(value: string | undefined): number | null {
  const n = Number.parseInt(value ?? '', 10)
  return n >= 1 && n <= 31 ? n : null
}

export async function readBodyCore(h: DbAdapter): Promise<Body> {
  const p = await h.get<{ sex: string | null; birth_year: number | null; height_cm: number | null }>(
    'SELECT sex, birth_year, height_cm FROM user_profile WHERE id = 1',
  )
  const get = async (k: string) => (await h.get<{ value: string }>('SELECT value FROM settings WHERE key = ?', [k]))?.value
  return {
    heightCm: p?.height_cm ?? null,
    sex: p?.sex === 'male' || p?.sex === 'female' ? p.sex : 'unspecified',
    birthYear: p?.birth_year ?? null,
    birthMonth: birthPart(await get(MONTH_KEY)),
    birthDay: birthPart(await get(DAY_KEY)),
  }
}

const sexText = (s: Sex) => (s === 'male' ? 'Male' : s === 'female' ? 'Female' : 'Other')

function birthText(b: Body): string {
  if (b.birthYear == null) return 'Not set'
  if (b.birthMonth == null || b.birthDay == null) return String(b.birthYear)
  return `${b.birthDay} ${MONTHS[b.birthMonth - 1]} ${b.birthYear}`
}

export function bodyChanges(
  before: Body,
  after: Body,
  imperial: boolean,
): Array<{ label: 'Height' | 'Sex' | 'Birth Date'; before: string; after: string }> {
  const changes: ReturnType<typeof bodyChanges> = []
  const a = before.heightCm
  const b = after.heightCm
  // Under 0.5 cm is a unit round trip (5 ft 11 in is 180.34 cm), not an edit.
  if ((a == null) !== (b == null) || (a != null && b != null && Math.abs(a - b) >= 0.5)) {
    const text = (cm: number | null) => (cm == null ? 'Not set' : heightText(cm, imperial))
    changes.push({ label: 'Height', before: text(a), after: text(b) })
  }
  if (before.sex !== after.sex) changes.push({ label: 'Sex', before: sexText(before.sex), after: sexText(after.sex) })
  if (before.birthYear !== after.birthYear || before.birthMonth !== after.birthMonth || before.birthDay !== after.birthDay) {
    changes.push({ label: 'Birth Date', before: birthText(before), after: birthText(after) })
  }
  return changes
}

/** The goal in force: a structural subset of `CurrentGoal`. */
export interface GoalNow {
  goalType: Goal
  targetKcal: number
  protein_g: number
  adaptive: boolean
}

/** Change Goal's recompute and guards, on the same goal, pace and protein. */
export function bodyReplan(
  ctx: {
    goal: GoalNow
    phaseRateLb: number | null
    weightKg: number
    activity: ActivityLevel
    learnedTdee: number | null
    experience: TrainingExperience
  },
  body: Body,
  nowMs: number,
): Replan {
  const pctPerWeek =
    ctx.phaseRateLb != null
      ? (ctx.phaseRateLb / LB_PER_KG / ctx.weightKg) * 100
      : paceChoices(ctx.goal.goalType, ctx.experience, null).initial
  return replan({
    ...body,
    weightKg: ctx.weightKg,
    activity: ctx.activity,
    goal: ctx.goal.goalType,
    pctPerWeek,
    goalWeightKg: null,
    keepProtein_g: ctx.goal.protein_g,
    learnedTdee: ctx.learnedTdee,
    nowMs,
  })
}

export function bodyReview(i: {
  changes: ReturnType<typeof bodyChanges>
  goal: GoalNow
  plan: Replan
}): { title: string; message: string; options: Array<'save' | 'keep' | 'new'> } {
  // A withheld deficit turns the goal to maintain: hand-set numbers must not keep the deficit.
  const guarded = i.plan.deficitWithheld !== false
  const handSet = !i.goal.adaptive && !guarded
  const from = Math.round(i.goal.targetKcal)
  const to = Math.round(i.plan.target)
  const lines = [
    ...i.changes.map((c) => `${c.label} ${c.before} to ${c.after}`),
    from === to ? `Calories stay ${kcal(from)}` : `Calories ${kcal(from)} to ${kcal(to)}`,
    `Protein stays ${kcal(i.goal.protein_g)} g`,
  ]
  if (handSet) lines.push('You set your own numbers, so they stay unless you pick Use New Numbers.')
  lines.push('')
  if (!guarded) lines.push(i.goal.adaptive ? 'Your goal and weekly adjusting stay on.' : 'Your goal stays as it is.')
  if (i.plan.note) lines.push(i.plan.note)
  return {
    title: i.changes.length === 1 ? 'Save this change?' : 'Save these changes?',
    message: lines.join('\n'),
    options: handSet ? ['keep', 'new'] : ['save'],
  }
}

export interface BodyUndo {
  before: Body
  goalId: number | null
}

async function writeProfile(h: DbAdapter, b: Body): Promise<void> {
  await h.run('UPDATE user_profile SET sex = ?, birth_year = ?, height_cm = ? WHERE id = 1', [b.sex, b.birthYear, b.heightCm])
}

/** Profile, birth date and (unless Keep My Numbers) a no-pace goals row, in one transaction. */
export async function saveBodyCore(h: DbAdapter, after: Body, targets: Replan | null, adaptive: boolean, now: number): Promise<BodyUndo> {
  return h.transaction(async (tx) => {
    const before = await readBodyCore(tx)
    await writeProfile(tx, after)
    // An old profile has only the year: an untouched birth date writes no month or day.
    if (after.birthMonth != null && after.birthDay != null) {
      await tx.run('INSERT OR REPLACE INTO settings (key, value) VALUES (?,?)', [MONTH_KEY, String(after.birthMonth)])
      await tx.run('INSERT OR REPLACE INTO settings (key, value) VALUES (?,?)', [DAY_KEY, String(after.birthDay)])
    }
    if (!targets) return { before, goalId: null }
    const r = await tx.run(
      `INSERT INTO goals
         (effective_from, goal_type, rate_lb_per_week, target_kcal, target_raw_kcal,
          floor_applied, protein_g, fat_g, carbs_g, bmr, tdee, adaptive)
       VALUES (?,?,NULL,?,?,?,?,?,?,?,?,?)`,
      [now, targets.goal, targets.target, targets.targetRaw, targets.floorApplied ? 1 : 0, targets.macros.protein_g,
        targets.macros.fat_g, targets.macros.carbs_g, targets.bmr, targets.tdee, adaptive ? 1 : 0],
    )
    return { before, goalId: Number(r.lastInsertRowId) }
  })
}

export async function undoBodyCore(h: DbAdapter, undo: BodyUndo): Promise<void> {
  await h.transaction(async (tx) => {
    await writeProfile(tx, undo.before)
    for (const [key, value] of [[MONTH_KEY, undo.before.birthMonth], [DAY_KEY, undo.before.birthDay]] as const) {
      if (value == null) await tx.run('DELETE FROM settings WHERE key = ?', [key])
      else await tx.run('INSERT OR REPLACE INTO settings (key, value) VALUES (?,?)', [key, String(value)])
    }
    if (undo.goalId != null) await tx.run('DELETE FROM goals WHERE id = ?', [undo.goalId])
  })
}
