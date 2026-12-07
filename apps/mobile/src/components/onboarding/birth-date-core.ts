/** month is 1 to 12. */
export function daysInMonth(year: number, month: number): number {
  return new Date(year, month, 0).getDate()
}

/** Local midnight of that day; the day is cut to the month's length, then the date is held inside [min, max]. */
export function birthDateFrom(parts: { day: number; month: number; year: number }, min: Date, max: Date): Date {
  const day = Math.min(parts.day, daysInMonth(parts.year, parts.month))
  const date = new Date(parts.year, parts.month - 1, day)
  if (date < min) return min
  if (date > max) return max
  return date
}
