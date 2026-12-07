import type { DbAdapter } from '@nutai/db-adapter'
import { localDate, slotFor } from '../data/date-utils'

/**
 * Reminder planning: WHEN a nudge is worth sending, decided from the user's own
 * logging history — never a fixed hour, never a server. Platform scheduling
 * lives elsewhere; this file has ZERO React Native imports and is tested under Node.
 *
 * Rules, each a promise from onboarding or the brand:
 * - Learned, not fixed: a slot earns a reminder only after it was logged on
 *   at least MIN_DAYS of the last WINDOW_DAYS days.
 * - Fires GRACE_MIN after the user's usual time, and never if that slot is
 *   already logged today.
 * - Quiet hours: nothing before 07:00 or after 22:00.
 * - Off entirely when reminders are off, or when a professional is guiding the
 *   user (`suppressNudges`).
 * - Copy is an offer, never a scold: no "you forgot", no streak threats. The
 *   line rotates by day, and says how much protein is left when that is known.
 * - Capped: at most DAILY_CAP a day and WEEKLY_CAP in any 7 days.
 * - Backs off: after REDUCE_AFTER reminders in a row with no meal logged in the
 *   RESPONSE_WINDOW after each, one a day; after PAUSE_AFTER, none. Only the
 *   last BACKOFF_LOOKBACK_DAYS count, so a pause ends on its own a week later.
 */

export const WINDOW_DAYS = 14
export const MIN_DAYS = 4
export const GRACE_MIN = 45
const QUIET_START_MIN = 22 * 60
const QUIET_END_MIN = 7 * 60

export const DAILY_CAP = 2
export const WEEKLY_CAP = 10
export const RESPONSE_WINDOW_MS = 3 * 3_600_000
export const REDUCE_AFTER = 3
export const PAUSE_AFTER = 6
export const BACKOFF_LOOKBACK_DAYS = 7
const DAY_MS = 86_400_000

export type Slot = 'breakfast' | 'lunch' | 'dinner' | 'snack'

export interface PlannedReminder {
  /** Stable id: one per slot per day, so rescheduling replaces rather than duplicates. */
  id: string
  slot: Slot
  fireAt: number
  title: string
  body: string
}

/** A reminder that was scheduled and reached its time without being replaced: as good as delivered. */
export interface SentReminder {
  fireAt: number
  slot: Slot
}

export interface ReminderLedger {
  /** The plan last handed to the OS. */
  planned: SentReminder[]
  sent: SentReminder[]
}

const TITLE: Record<Slot, string> = { breakfast: 'Breakfast', lunch: 'Lunch', dinner: 'Dinner', snack: 'Snack' }

/** Several lines per slot, rotated by day so the same one never lands two days running. */
export const COPY: Record<Slot, readonly string[]> = {
  breakfast: [
    'Had breakfast? A photo is enough to log it.',
    'Breakfast takes one tap to log again if it is your usual.',
    'Morning. Snap breakfast whenever you get to it.',
  ],
  lunch: [
    'Logging lunch takes one photo.',
    'Lunch time. Your usual is one tap away.',
    'Eating now? Snap it and you are done.',
  ],
  dinner: [
    'Dinner time. Snap it when you’re ready.',
    'Dinner is a good one to log: one photo does it.',
    'Had dinner? Log it in a tap.',
  ],
  snack: [
    'Had a snack? Log it in a tap.',
    'Snacks count too. One tap logs it.',
    'A quick photo logs that snack.',
  ],
}

/** Used for today's reminders when the protein still to eat is known. `{g}` and `{meal}` are filled in. */
export const PROTEIN_COPY: readonly string[] = [
  'About {g} g of protein to go today. {meal} is a good place for some of it.',
  '{meal} time. About {g} g of protein still to eat today.',
  'Around {g} g of protein left for today. Log {meal} to see where you land.',
]
/** Below this the plain line is used: "5 g to go" is not worth a notification's first words. */
export const PROTEIN_COPY_MIN_G = 15

function copyFor(slot: Slot, fireAt: number, proteinLeft_g: number | null): string {
  const d = new Date(fireAt)
  // Local day count: moves by one each day, so consecutive days never share a line.
  const day = Math.round(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / DAY_MS)
  if (proteinLeft_g != null && proteinLeft_g >= PROTEIN_COPY_MIN_G) {
    const g = String(Math.round(proteinLeft_g / 5) * 5)
    const line = PROTEIN_COPY[day % PROTEIN_COPY.length]!
    const meal = line.startsWith('{meal}') ? TITLE[slot] : TITLE[slot].toLowerCase()
    return line.replace('{g}', g).replace('{meal}', meal)
  }
  const lines = COPY[slot]
  return lines[day % lines.length]!
}

function minutesOfDay(ms: number): number {
  const d = new Date(ms)
  return d.getHours() * 60 + d.getMinutes()
}

function median(xs: number[]): number {
  const s = [...xs].sort((a, b) => a - b)
  const mid = Math.floor(s.length / 2)
  return s.length % 2 ? s[mid]! : Math.round((s[mid - 1]! + s[mid]!) / 2)
}

/** Usual logging minute-of-day and days logged per slot, only for slots with enough history. */
function slotHabits(mealTimes: number[], now: number): Map<Slot, { minute: number; days: number }> {
  const since = now - WINDOW_DAYS * DAY_MS
  const bySlot = new Map<Slot, { days: Set<string>; minutes: number[] }>()
  for (const t of mealTimes) {
    if (t < since || t > now) continue
    const slot = slotFor(t) as Slot
    const entry = bySlot.get(slot) ?? { days: new Set(), minutes: [] }
    entry.days.add(localDate(t))
    entry.minutes.push(minutesOfDay(t))
    bySlot.set(slot, entry)
  }
  const out = new Map<Slot, { minute: number; days: number }>()
  for (const [slot, e] of bySlot) {
    if (e.days.size >= MIN_DAYS) out.set(slot, { minute: median(e.minutes), days: e.days.size })
  }
  return out
}

function atMinute(dayMs: number, minute: number): number {
  const d = new Date(dayMs)
  d.setHours(Math.floor(minute / 60), minute % 60, 0, 0)
  return d.getTime()
}

export type Backoff = 'normal' | 'reduced' | 'paused'

/**
 * How many of the most recent reminders in a row went unanswered: no meal
 * logged in the RESPONSE_WINDOW after each. Reminders older than
 * BACKOFF_LOOKBACK_DAYS are forgotten, which is how a pause ends.
 */
export function unansweredInARow(sent: readonly SentReminder[], mealTimes: readonly number[], now: number): number {
  const recent = sent
    .filter((r) => r.fireAt <= now && r.fireAt > now - BACKOFF_LOOKBACK_DAYS * DAY_MS)
    .sort((a, b) => b.fireAt - a.fireAt)
  let n = 0
  for (const r of recent) {
    // Still inside its window: not yet unanswered, and it says nothing about the ones before it.
    if (now < r.fireAt + RESPONSE_WINDOW_MS) continue
    if (mealTimes.some((t) => t > r.fireAt && t <= r.fireAt + RESPONSE_WINDOW_MS)) break
    n++
  }
  return n
}

export function backoff(sent: readonly SentReminder[], mealTimes: readonly number[], now: number): Backoff {
  const n = unansweredInARow(sent, mealTimes, now)
  return n >= PAUSE_AFTER ? 'paused' : n >= REDUCE_AFTER ? 'reduced' : 'normal'
}

/**
 * Reminders for the rest of today and all of tomorrow. Tomorrow is included so
 * a reminder still fires if the app is not opened again before then; each app
 * open or log change replans and replaces by id.
 */
export function planReminders(input: {
  now: number
  mealTimes: number[]
  loggedSlotsToday: ReadonlySet<string>
  enabled: boolean
  suppressNudges: boolean
  /** Reminders already delivered (see `advanceLedger`). Drives the caps and the back-off. */
  sent?: readonly SentReminder[]
  /** Protein still to eat today, when there is a goal. Only today's reminders use it. */
  proteinLeft_g?: number | null
}): PlannedReminder[] {
  if (!input.enabled || input.suppressNudges) return []
  const sent = input.sent ?? []
  const level = backoff(sent, input.mealTimes, input.now)
  if (level === 'paused') return []
  const perDay = level === 'reduced' ? 1 : DAILY_CAP

  const today = localDate(input.now)
  // Noon of the next local date, not now + 24 h: on a 25-hour day that is still today.
  const n = new Date(input.now)
  const tomorrow = new Date(n.getFullYear(), n.getMonth(), n.getDate() + 1, 12).getTime()
  const candidates: Array<PlannedReminder & { days: number }> = []

  for (const [slot, habit] of slotHabits(input.mealTimes, input.now)) {
    const fireMinute = habit.minute + GRACE_MIN
    if (fireMinute < QUIET_END_MIN || fireMinute >= QUIET_START_MIN) continue
    const add = (dayMs: number, proteinLeft_g: number | null) => {
      const fireAt = atMinute(dayMs, fireMinute)
      candidates.push({
        id: `${localDate(dayMs)}:${slot}`,
        slot,
        fireAt,
        title: TITLE[slot],
        body: copyFor(slot, fireAt, proteinLeft_g),
        days: habit.days,
      })
    }
    if (atMinute(input.now, fireMinute) > input.now && !input.loggedSlotsToday.has(slot)) add(input.now, input.proteinLeft_g ?? null)
    add(tomorrow, null)
  }

  // Daily cap: the strongest habits keep their reminder (the meals most likely to be eaten and worth a nudge).
  const sentToday = sent.filter((r) => localDate(r.fireAt) === today).length
  const kept: PlannedReminder[] = []
  for (const date of [today, localDate(tomorrow)]) {
    const room = Math.max(0, perDay - (date === today ? sentToday : 0))
    const forDay = candidates
      .filter((c) => localDate(c.fireAt) === date)
      .sort((a, b) => b.days - a.days || a.fireAt - b.fireAt)
      .slice(0, room)
    for (const { days: _days, ...r } of forDay) kept.push(r)
  }

  // Weekly cap, soonest first.
  const sentThisWeek = sent.filter((r) => r.fireAt > input.now - 7 * DAY_MS && r.fireAt <= input.now).length
  return kept.sort((a, b) => a.fireAt - b.fireAt).slice(0, Math.max(0, WEEKLY_CAP - sentThisWeek))
}

const LEDGER_KEEP_DAYS = 14

/**
 * Roll the ledger forward at each replan. Anything from the previous plan whose
 * time has passed was delivered: a reminder that was cancelled first (the slot
 * got logged, reminders were turned off) was dropped from `planned` by the
 * replan that cancelled it. `scheduled` is what was actually handed to the OS
 * this time: empty when permission is missing.
 */
export function advanceLedger(prev: ReminderLedger, scheduled: readonly PlannedReminder[], now: number): ReminderLedger {
  const delivered = prev.planned.filter((p) => p.fireAt <= now)
  return {
    planned: scheduled.map((r) => ({ fireAt: r.fireAt, slot: r.slot })),
    sent: [...prev.sent, ...delivered].filter((r) => r.fireAt > now - LEDGER_KEEP_DAYS * DAY_MS),
  }
}

export function parseLedger(raw: string | null | undefined): ReminderLedger {
  try {
    const v = JSON.parse(raw ?? '') as Partial<ReminderLedger> | null
    return { planned: Array.isArray(v?.planned) ? v.planned : [], sent: Array.isArray(v?.sent) ? v.sent : [] }
  } catch {
    return { planned: [], sent: [] }
  }
}

/** The DB half: history and today's logged slots. */
export async function reminderInputsCore(
  h: DbAdapter,
  now: number,
): Promise<{ mealTimes: number[]; loggedSlotsToday: Set<string> }> {
  const since = now - WINDOW_DAYS * DAY_MS
  const rows = await h.all<{ logged_at: number; local_date: string; meal_slot: string | null }>(
    `SELECT logged_at, local_date, meal_slot FROM meals
     WHERE analysis_status IN ('complete','manual') AND logged_at >= ?`,
    [since],
  )
  const today = localDate(now)
  return {
    mealTimes: rows.map((r) => r.logged_at),
    loggedSlotsToday: new Set(rows.filter((r) => r.local_date === today).map((r) => r.meal_slot ?? slotFor(r.logged_at))),
  }
}
