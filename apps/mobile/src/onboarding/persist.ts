import Storage from 'expo-sqlite/kv-store'
import { migrate } from '@nutai/db-adapter'
import type { CalorieTarget, MacroTargets } from '@nutai/goals'
import { openUserDb } from '../db/expo-adapter'
import { ONBOARDING_DONE_KEY } from './done-key'
import { localDate } from '../data/date-utils'
import { emitLogChanged } from '../data/events'
import { planInputs } from './plan-core'
import { activityFor, type OnboardingAnswers } from './store'

/**
 * Write the onboarding result into `user.db`.
 *
 * The `goals` table is APPEND-ONLY. A goal change is a new row, never an UPDATE,
 * so a historical day can always be read against the target that was actually in
 * force that day. Recomputing March against August's target would silently
 * rewrite whether someone hit their goal three months ago.
 *
 * `target_raw_kcal` and `floor_applied` are stored alongside the final target,
 * because "1,200 because we clamped it" and "1,200 because that is your maths"
 * are different facts and the Settings screen has to be able to tell them apart.
 */
export async function persistOnboarding(
  answers: OnboardingAnswers,
  target: CalorieTarget,
  macros: MacroTargets,
): Promise<void> {
  const db = await openUserDb()
  const now = Date.now()

  await migrate(db, now)

  const plan = planInputs(answers)

  await db.transaction(async (tx) => {
    await tx.run(
      `INSERT OR REPLACE INTO user_profile
         (id, sex, birth_year, height_cm, activity_level, units, weight_visible,
          gamification, inference_path, created_at)
       VALUES (1, ?, ?, ?, ?, ?, 1, ?, ?, ?)`,
      [
        answers.sex,
        answers.birthYear,
        answers.heightCm,
        activityFor(answers.workoutsPerWeek),
        answers.units,
        1,
        answers.provider && answers.provider !== 'none' ? 'cloud' : 'none',
        now,
      ],
    )

    await tx.run(
      `INSERT INTO goals
         (effective_from, goal_type, rate_lb_per_week, target_kcal, target_raw_kcal,
          floor_applied, protein_g, fat_g, carbs_g, bmr, tdee, adaptive)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,1)`,
      [
        now,
        plan.goal,
        plan.rateLbPerWeek,
        target.target,
        target.targetRaw,
        target.floorApplied ? 1 : 0,
        macros.protein_g,
        macros.fat_g,
        macros.carbs_g,
        target.bmr,
        target.tdee,
      ],
    )

    if (answers.weightKg != null) {
      await tx.run(
        'INSERT OR REPLACE INTO weight_entries (local_date, weight_kg, logged_at) VALUES (?,?,?)',
        [localDate(now), answers.weightKg, now],
      )
    }

    // Defaults for everything onboarding no longer asks. Each is changed later
    // in Profile, or asked in context (Health, reminders); writing them here
    // means no reader ever sees a missing row.
    const settings: Array<[string, string]> = [
      ['goal.desiredWeightKg', String(plan.targetKg ?? answers.weightKg ?? '')],
      // Protein-first: Today leads with protein left.
      ['today.emphasis', 'protein'],
      ['calories.rollover', 'false'],
      ['calories.rolloverCapKcal', '200'],
      ['coaching.suppressNudges', 'false'],
      ['reminders.enabled', 'false'],
      ['streak.enabled', 'true'],
      // Only shows once a meal has been saved, and then relogging is one tap.
      ['foods.savedPinned', 'true'],
      ['healthScore.visible', 'false'],
      ['health.intent', 'false'],
      // THE canonical keys the scan orchestrator reads. Photo-scan setup comes
      // after this write, and the key form sets both when a key verifies.
      ['provider', answers.provider ?? 'none'],
      ['provider_model', answers.providerModel ?? ''],
      ['units', answers.units],
      // The full birth date, so the under-18 guard can use the real age. Only the year lives in user_profile.
      ...(answers.birthMonth != null && answers.birthDay != null
        ? ([
            ['profile.birthMonth', String(answers.birthMonth)],
            ['profile.birthDay', String(answers.birthDay)],
          ] as Array<[string, string]>)
        : []),
    ]

    for (const [key, value] of settings) {
      await tx.run('INSERT OR REPLACE INTO settings (key, value) VALUES (?,?)', [key, value])
    }
  })

  await db.close()
  await Storage.setItem(ONBOARDING_DONE_KEY, 'true')
  // The home-screen widget and the reminder plan were made before there was a goal: have them redo it.
  emitLogChanged('goal')
}
