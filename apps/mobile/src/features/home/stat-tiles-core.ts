/** The workout card's wording. Pure, so it is tested without a device. */

/** The longest value the card shows: two cards share one row. */
const MAX_VALUE = 10

/**
 * The workout tile's value: the day's workout by the first word of its name, a count when there are
 * several, or the day type when nothing is logged. `spoken` is the same fact in full, for a screen reader.
 */
export function workoutTile(entries: ReadonlyArray<{ name: string }>, isTraining: boolean): { value: string; spoken: string } {
  const first = entries[0]
  if (!first) return isTraining ? { value: 'Training', spoken: 'Training day, nothing logged' } : { value: 'Rest', spoken: 'Rest day, nothing logged' }
  if (entries.length > 1) {
    const n = entries.length.toLocaleString()
    return { value: `${n} Done`, spoken: `${n} workouts logged` }
  }
  // "Weight Lifting, Medium, 60 min": the tile has room for the first word, and the whole name is spoken.
  const name = first.name.trim()
  const word = name.split(/[\s,]+/)[0] ?? ''
  if (!word) return { value: '1 Done', spoken: '1 workout logged' }
  return { value: word.length > MAX_VALUE ? `${word.slice(0, MAX_VALUE - 1)}…` : word, spoken: name }
}
