/**
 * When the local calendar day next turns over. Pure, so a DST day (23 or 25
 * hours) is tested under Node; `useLocalDate` sets its timer from this.
 */
export function msUntilNextLocalDay(now: number): number {
  const next = new Date(now)
  // setHours(24) is local midnight tomorrow, DST included.
  next.setHours(24, 0, 0, 0)
  return next.getTime() - now
}
