/** How a workout from Log Exercise is named. Pure, so it is tested without a device. */

const DASH = /\s+—\s+/g

/** Each word capitalised, except the unit in "60 min". Upper-case letters stay ("HIIT"). */
const titleCase = (text: string) => text.replace(/\S+/g, (word) => (word === 'min' ? word : word.charAt(0).toUpperCase() + word.slice(1)))

/** The name a new workout is stored under: "Weight Lifting, Medium, 60 min". Title Case, commas, no dash. */
export function workoutName(name: string, ...details: string[]): string {
  return titleCase([name.trim().replace(DASH, ', '), ...details].join(', '))
}

/**
 * A stored workout name as it is shown. Names logged before were "Weight lifting — medium, 60 min";
 * they read as a new one does. A name with no dash is the user's own and is not touched.
 */
export function displayWorkoutName(stored: string): string {
  const cleaned = stored.replace(DASH, ', ')
  return cleaned === stored ? stored : titleCase(cleaned)
}
