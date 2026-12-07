import { emitLogChanged } from '../../data/events'
import { db, latestWeightKg } from '../../data/repo'
import { recentWorkoutsCore, type WorkoutRow } from '../../data/today-core'
import {
  lastSessionNamedCore,
  lastSetsForCore,
  recentExercisesCore,
  saveWorkoutCore,
  workoutDetailCore,
  type SaveWorkoutInput,
  type WorkoutDetail,
  type WorkoutSet,
} from './workout-core'

/** The data side of lifting sessions: the one write and the reads the workout screens use. */

/** Saves a lifting session and returns its id. An 'exercise' change, as every logged workout is. */
export async function saveWorkout(input: SaveWorkoutInput): Promise<number> {
  const id = await saveWorkoutCore(await db(), input, await latestWeightKg())
  emitLogChanged('exercise')
  return id
}

export const workoutDetail = async (entryId: number): Promise<WorkoutDetail | null> => workoutDetailCore(await db(), entryId)

export const recentWorkouts = async (limit = 10): Promise<WorkoutRow[]> => recentWorkoutsCore(await db(), limit)

export const lastSetsFor = async (exercise: string): Promise<WorkoutSet[]> => lastSetsForCore(await db(), exercise)

/** The most recent lifting session, of any name when none is given. */
export const lastSessionNamed = async (name?: string): Promise<{ id: number; name: string } | null> =>
  lastSessionNamedCore(await db(), name)

export const recentExercises = async (): Promise<string[]> => recentExercisesCore(await db())
