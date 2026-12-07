/** Which muscles each built-in lift trains. Pure data: no React Native or Expo imports. */

/** Display order; also the tie-break everywhere. */
export const REGIONS = [
  'shoulders',
  'chest',
  'biceps',
  'triceps',
  'forearms',
  'abs',
  'traps',
  'upperBack',
  'lats',
  'lowerBack',
  'glutes',
  'quads',
  'hamstrings',
  'calves',
] as const
export type Region = (typeof REGIONS)[number]

export const REGION_NAMES: Record<Region, string> = {
  shoulders: 'Shoulders',
  chest: 'Chest',
  biceps: 'Biceps',
  triceps: 'Triceps',
  forearms: 'Forearms',
  abs: 'Abs',
  traps: 'Traps',
  upperBack: 'Upper Back',
  lats: 'Lats',
  lowerBack: 'Lower Back',
  glutes: 'Glutes',
  quads: 'Quads',
  hamstrings: 'Hamstrings',
  calves: 'Calves',
}

/** Adductors are a helper only; they have no region on the map. */
export type Helper = Region | 'adductors'
export type DeltHead = 'Front' | 'Side' | 'Rear'

export interface LiftMuscles {
  primary: readonly Region[]
  secondary: readonly Helper[]
  /** Set exactly when shoulders is primary or secondary. */
  head?: DeltHead
}

export const LIFT_MUSCLES: Readonly<Record<string, LiftMuscles>> = {
  'Bench Press': { primary: ['chest'], secondary: ['shoulders', 'triceps'], head: 'Front' },
  'Incline Bench Press': { primary: ['chest'], secondary: ['shoulders', 'triceps'], head: 'Front' },
  'Decline Bench Press': { primary: ['chest'], secondary: ['triceps'] },
  'Dumbbell Bench Press': { primary: ['chest'], secondary: ['shoulders', 'triceps'], head: 'Front' },
  'Incline Dumbbell Press': { primary: ['chest'], secondary: ['shoulders', 'triceps'], head: 'Front' },
  'Chest Fly': { primary: ['chest'], secondary: ['shoulders'], head: 'Front' },
  'Cable Crossover': { primary: ['chest'], secondary: ['shoulders'], head: 'Front' },
  'Push Up': { primary: ['chest'], secondary: ['triceps', 'shoulders', 'abs'], head: 'Front' },
  'Chest Dip': { primary: ['chest', 'triceps'], secondary: ['shoulders'], head: 'Front' },
  Deadlift: { primary: ['glutes', 'hamstrings'], secondary: ['lowerBack', 'quads', 'traps'] },
  'Barbell Row': { primary: ['lats', 'upperBack'], secondary: ['biceps', 'lowerBack', 'shoulders'], head: 'Rear' },
  'Dumbbell Row': { primary: ['lats', 'upperBack'], secondary: ['biceps', 'shoulders'], head: 'Rear' },
  'Seated Cable Row': { primary: ['upperBack', 'lats'], secondary: ['biceps', 'shoulders'], head: 'Rear' },
  'T Bar Row': { primary: ['upperBack', 'lats'], secondary: ['biceps', 'lowerBack', 'shoulders'], head: 'Rear' },
  'Lat Pulldown': { primary: ['lats'], secondary: ['biceps', 'upperBack'] },
  'Pull Up': { primary: ['lats'], secondary: ['biceps', 'upperBack', 'forearms'] },
  'Chin Up': { primary: ['lats', 'biceps'], secondary: ['upperBack', 'forearms'] },
  'Face Pull': { primary: ['shoulders', 'upperBack'], secondary: ['traps'], head: 'Rear' },
  'Back Extension': { primary: ['lowerBack'], secondary: ['glutes', 'hamstrings'] },
  'Overhead Press': { primary: ['shoulders'], secondary: ['triceps', 'traps'], head: 'Front' },
  'Dumbbell Shoulder Press': { primary: ['shoulders'], secondary: ['triceps'], head: 'Front' },
  'Arnold Press': { primary: ['shoulders'], secondary: ['triceps'], head: 'Front' },
  'Lateral Raise': { primary: ['shoulders'], secondary: ['traps'], head: 'Side' },
  'Front Raise': { primary: ['shoulders'], secondary: [], head: 'Front' },
  'Rear Delt Fly': { primary: ['shoulders'], secondary: ['upperBack'], head: 'Rear' },
  'Upright Row': { primary: ['shoulders', 'traps'], secondary: ['biceps'], head: 'Side' },
  Shrug: { primary: ['traps'], secondary: ['forearms'] },
  'Barbell Curl': { primary: ['biceps'], secondary: ['forearms'] },
  'Dumbbell Curl': { primary: ['biceps'], secondary: ['forearms'] },
  'Hammer Curl': { primary: ['biceps', 'forearms'], secondary: [] },
  'Preacher Curl': { primary: ['biceps'], secondary: ['forearms'] },
  'Cable Curl': { primary: ['biceps'], secondary: ['forearms'] },
  'Triceps Pushdown': { primary: ['triceps'], secondary: [] },
  'Skull Crusher': { primary: ['triceps'], secondary: [] },
  'Overhead Triceps Extension': { primary: ['triceps'], secondary: [] },
  'Close Grip Bench Press': { primary: ['triceps'], secondary: ['chest', 'shoulders'], head: 'Front' },
  'Triceps Dip': { primary: ['triceps'], secondary: ['chest', 'shoulders'], head: 'Front' },
  Squat: { primary: ['quads', 'glutes'], secondary: ['adductors', 'hamstrings', 'lowerBack'] },
  'Front Squat': { primary: ['quads'], secondary: ['glutes', 'adductors', 'abs'] },
  'Goblet Squat': { primary: ['quads'], secondary: ['glutes', 'adductors', 'abs'] },
  'Hack Squat': { primary: ['quads'], secondary: ['glutes'] },
  'Leg Press': { primary: ['quads'], secondary: ['glutes', 'adductors'] },
  'Romanian Deadlift': { primary: ['hamstrings', 'glutes'], secondary: ['lowerBack'] },
  'Bulgarian Split Squat': { primary: ['quads', 'glutes'], secondary: ['adductors', 'hamstrings'] },
  Lunge: { primary: ['quads', 'glutes'], secondary: ['adductors', 'hamstrings'] },
  'Leg Extension': { primary: ['quads'], secondary: [] },
  'Leg Curl': { primary: ['hamstrings'], secondary: ['calves'] },
  'Hip Thrust': { primary: ['glutes'], secondary: ['hamstrings'] },
  'Calf Raise': { primary: ['calves'], secondary: [] },
  Plank: { primary: ['abs'], secondary: [] },
  Crunch: { primary: ['abs'], secondary: [] },
  'Cable Crunch': { primary: ['abs'], secondary: [] },
  'Hanging Leg Raise': { primary: ['abs'], secondary: ['forearms'] },
  'Russian Twist': { primary: ['abs'], secondary: [] },
  'Ab Wheel Rollout': { primary: ['abs'], secondary: ['lats'] },
  'Wrist Curl': { primary: ['forearms'], secondary: [] },
  'Seated Calf Raise': { primary: ['calves'], secondary: [] },
  'Good Morning': { primary: ['hamstrings', 'lowerBack'], secondary: ['glutes'] },
  'Cable Lateral Raise': { primary: ['shoulders'], secondary: ['traps'], head: 'Side' },
}

/** Keys are lower-case lift names. */
export type CustomMuscles = Readonly<Record<string, { primary: readonly Region[]; secondary: readonly Region[] }>>

const BUILT_IN_BY_LOWER = new Map(Object.entries(LIFT_MUSCLES).map(([name, m]) => [name.toLowerCase(), m]))

/** Built-in lifts win over custom answers; names match case-insensitively. */
export function musclesOf(name: string, custom: CustomMuscles): LiftMuscles | null {
  const key = name.trim().toLowerCase()
  return BUILT_IN_BY_LOWER.get(key) ?? (Object.hasOwn(custom, key) ? custom[key] : null) ?? null
}
