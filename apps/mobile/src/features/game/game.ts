import { useCallback, useEffect, useRef, useState } from 'react'
import { AppState } from 'react-native'
import { localDate } from '../../data/date-utils'
import { emitLogChanged, onLogChanged, sharedRead } from '../../data/events'
import { db, putSetting, setting } from '../../data/repo'
import { loadHistory } from '../../data/today'
import { useLocalDate } from '../../hooks/useToday'
import { lessonPath, type LessonPath } from './lessons'
import {
  activeDaysInWeek,
  consistencyOf,
  dayOf,
  levelFor,
  lifetimeXp,
  personalBests,
  questsFor,
  setWaterDayCore,
  toggleHabitCore,
  type Consistency,
  type DayFact,
  type History,
  type Level,
  type PersonalBests,
  type QuestOptions,
} from './progress-core'
import { proteinTargetReached, weeklyQuest, type Quest, type WeeklyQuest } from './quests-core'

/**
 * The data side of the game lane: one read of everything the cards and the two
 * screens show, plus the few writes (habits, lesson completion).
 *
 * Stored state is three settings rows; everything else is derived on read.
 */

const KEY = {
  /** "true" once the user opts in to the creatine habit from the card. */
  creatine: 'game.creatine',
  /** Dates read as today with creatine tracking on: a past day keeps the quest it had. */
  creatineDays: 'game.creatineDays',
  /** JSON object: lesson id -> local date it was finished. */
  lessons: 'game.lessonsDone',
  /** JSON object: local date -> the XP that day has shown, so XP never goes down (see `lifetimeXp`). */
  xpByDay: 'game.xpByDay',
  /** The single total stored before XP was kept per day. Read only until `xpByDay` exists. */
  xpHighWater: 'game.xpHighWater',
} as const

export const WATER_GLASS_ML = 250

export interface GameState {
  today: string
  day: DayFact
  history: History
  options: QuestOptions
  quests: Quest[]
  weekly: WeeklyQuest
  proteinReached: boolean
  consistency: Consistency
  bests: PersonalBests
  xp: number
  /** The per-day XP behind `xp`; the weekly review sums its own 7 days from it. */
  xpByDay: Record<string, number>
  level: Level
  creatineTracking: boolean
  lessonsDone: Record<string, string>
  lessons: LessonPath
}

function parseObject<T>(raw: string): Record<string, T> {
  try {
    const v: unknown = JSON.parse(raw)
    return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, T>) : {}
  } catch {
    return {}
  }
}
const parseLessons = (raw: string) => parseObject<string>(raw)

async function read(now: number): Promise<GameState> {
  const today = localDate(now)
  const [history, creatine, lessonsRaw, byDayRaw, highWaterRaw, creatineDaysRaw] = await Promise.all([
    loadHistory(now),
    setting(KEY.creatine),
    setting(KEY.lessons, '{}'),
    setting(KEY.xpByDay, '{}'),
    setting(KEY.xpHighWater, '0'),
    setting(KEY.creatineDays, '{}'),
  ])
  const creatineDays = parseObject<number>(creatineDaysRaw)
  if (creatine === 'true' && !creatineDays[today]) {
    creatineDays[today] = 1
    await putSetting(KEY.creatineDays, JSON.stringify(creatineDays))
  }
  const options: QuestOptions = { creatine: creatine === 'true', today, creatineDays: new Set(Object.keys(creatineDays)) }
  const lessonsDone = parseLessons(lessonsRaw)
  const { xp, byDay } = lifetimeXp(history, {
    ...options,
    lessonsDone,
    shown: parseObject<number>(byDayRaw),
    legacyXp: Number(highWaterRaw) || 0,
  })
  const nextRaw = JSON.stringify(byDay)
  if (nextRaw !== byDayRaw) await putSetting(KEY.xpByDay, nextRaw)

  const consistency = consistencyOf(history, today)
  const day = dayOf(history, today)
  return {
    today,
    day,
    history,
    options,
    quests: questsFor(history, today, options),
    weekly: weeklyQuest(activeDaysInWeek(history, today)),
    proteinReached: proteinTargetReached(day),
    consistency,
    bests: personalBests(history, today),
    xp,
    xpByDay: byDay,
    level: levelFor(xp),
    creatineTracking: options.creatine,
    lessonsDone,
    lessons: lessonPath(new Set(Object.keys(lessonsDone)), consistency.totalActiveDays),
  }
}

// Four cards mount together and all reload on the same event: they share one read
// (`sharedRead`), keyed by the day so a new day never gets yesterday's answer.
export function loadGame(now = Date.now()): Promise<GameState> {
  return sharedRead(`game:${localDate(now)}`, now, () => read(now))
}

// Habit and lesson writes go through the shared signal as 'habit', so Home and the
// widgets refresh too; Health sync and the reminder planner ignore that kind.
const changed = () => emitLogChanged('habit')

export async function toggleCreatine(date: string, now = Date.now()): Promise<boolean> {
  const done = await toggleHabitCore(await db(), date, 'creatine', now)
  changed()
  return done
}

export async function setCreatineTracking(on: boolean, now = Date.now()): Promise<void> {
  await putSetting(KEY.creatine, String(on))
  if (!on) {
    // Off today means today never had the quest; otherwise tomorrow shows it unticked.
    const days = parseObject<number>(await setting(KEY.creatineDays, '{}'))
    delete days[localDate(now)]
    await putSetting(KEY.creatineDays, JSON.stringify(days))
  }
  changed()
}

/** Sets one day's water to one total. Zero clears the day. */
export async function setWaterDay(date: string, totalMl: number, now = Date.now()): Promise<void> {
  await setWaterDayCore(await db(), date, totalMl, now)
  changed()
}

/** Sets today's water to one total (the water card's drag and its buttons). */
export const setWaterToday = (totalMl: number, now = Date.now()): Promise<void> => setWaterDay(localDate(now), totalMl, now)

export async function completeLesson(id: string, now = Date.now()): Promise<void> {
  const done = parseLessons(await setting(KEY.lessons, '{}'))
  if (done[id]) return
  await putSetting(KEY.lessons, JSON.stringify({ ...done, [id]: localDate(now) }))
  changed()
}

/** Live game state: reloads after any log write, any habit or lesson change, on return to the app, and when the local day turns over. */
export function useGame(): GameState | null {
  const [state, setState] = useState<GameState | null>(null)
  const seq = useRef(0)
  // `day`, the quests and the creatine tick are today's: left open past midnight, they are read again.
  const today = useLocalDate()

  const refresh = useCallback(() => {
    const mine = ++seq.current
    loadGame()
      .then((next) => {
        if (mine === seq.current) setState(next)
      })
      // A failed read leaves the last good state on screen; the card renders null until there is one.
      .catch(() => undefined)
  }, [])

  useEffect(() => {
    refresh()
    const off = onLogChanged(refresh)
    const sub = AppState.addEventListener('change', (s) => {
      if (s === 'active') refresh()
    })
    return () => {
      off()
      sub.remove()
    }
  }, [refresh, today])

  return state
}
