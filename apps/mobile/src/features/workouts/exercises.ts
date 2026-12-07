/** The lifts a person can pick without typing: common barbell, dumbbell, cable and bodyweight work, by the part trained. */

export const EXERCISE_GROUPS = ['Chest', 'Back', 'Shoulders', 'Arms', 'Legs', 'Core'] as const
export type ExerciseGroup = (typeof EXERCISE_GROUPS)[number]

const BY_GROUP: Record<ExerciseGroup, readonly string[]> = {
  Chest: [
    'Bench Press',
    'Incline Bench Press',
    'Decline Bench Press',
    'Dumbbell Bench Press',
    'Incline Dumbbell Press',
    'Chest Fly',
    'Cable Crossover',
    'Push Up',
    'Chest Dip',
  ],
  Back: [
    'Deadlift',
    'Barbell Row',
    'Dumbbell Row',
    'Seated Cable Row',
    'T Bar Row',
    'Lat Pulldown',
    'Pull Up',
    'Chin Up',
    'Face Pull',
    'Back Extension',
    'Good Morning',
  ],
  Shoulders: [
    'Overhead Press',
    'Dumbbell Shoulder Press',
    'Arnold Press',
    'Lateral Raise',
    'Front Raise',
    'Rear Delt Fly',
    'Upright Row',
    'Shrug',
    'Cable Lateral Raise',
  ],
  Arms: [
    'Barbell Curl',
    'Dumbbell Curl',
    'Hammer Curl',
    'Preacher Curl',
    'Cable Curl',
    'Triceps Pushdown',
    'Skull Crusher',
    'Overhead Triceps Extension',
    'Close Grip Bench Press',
    'Triceps Dip',
    'Wrist Curl',
  ],
  Legs: [
    'Squat',
    'Front Squat',
    'Goblet Squat',
    'Hack Squat',
    'Leg Press',
    'Romanian Deadlift',
    'Bulgarian Split Squat',
    'Lunge',
    'Leg Extension',
    'Leg Curl',
    'Hip Thrust',
    'Calf Raise',
    'Seated Calf Raise',
  ],
  Core: ['Plank', 'Crunch', 'Cable Crunch', 'Hanging Leg Raise', 'Russian Twist', 'Ab Wheel Rollout'],
}

export interface Exercise {
  name: string
  group: ExerciseGroup
}

export const EXERCISES: readonly Exercise[] = EXERCISE_GROUPS.flatMap((group) => BY_GROUP[group].map((name) => ({ name, group })))
