import { describe, expect, it, vi } from 'vitest'
import { migrate, type DbAdapter } from '@nutai/db-adapter'
import { openMemoryDb } from '@nutai/db-adapter/node'
import { loadPreferencesCore } from './preferences-core'

/**
 * How many statements one change costs. The same screens are mounted as on a phone with three
 * tabs visited: each tab's `loadToday`, the widget's, and the game cards' read.
 */

const NOW = new Date(2026, 11, 5, 14).getTime()
const DATE = '2026-12-05'

const sql: string[] = []
function counted(d: DbAdapter): DbAdapter {
  return {
    all: (q, p) => (sql.push(q), d.all(q, p)),
    get: (q, p) => (sql.push(q), d.get(q, p)),
    run: (q, p) => (sql.push(q), d.run(q, p)),
    exec: (q) => (sql.push(q), d.exec(q)),
    transaction: (fn) => d.transaction((tx) => fn(counted(tx))),
    close: () => d.close(),
  }
}

const raw = openMemoryDb()
await migrate(raw, NOW)
await raw.run(
  `INSERT INTO goals (effective_from, goal_type, target_kcal, target_raw_kcal, protein_g, fat_g, carbs_g, bmr, tdee)
   VALUES (?, 'gain', 3000, 3000, 160, 80, 380, 1800, 2700)`,
  [NOW - 86_400_000],
)
const h = counted(raw)

vi.mock('./repo', () => ({
  db: async () => h,
  localDate: (ms: number) => {
    const d = new Date(ms)
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
  },
  loadPreferences: async () => loadPreferencesCore(h),
  setting: async (key: string, fallback = '') => (await h.get<{ value: string }>('SELECT value FROM settings WHERE key = ?', [key]))?.value ?? fallback,
  putSetting: async (key: string, value: string) => void (await h.run('INSERT OR REPLACE INTO settings (key, value) VALUES (?,?)', [key, value])),
}))
vi.mock('../health/store', () => ({ HEALTH_PLATFORM: false, readToday: async () => null }))

const { loadToday } = await import('./today')
const { loadGame, setWaterToday } = await import('../features/game/game')

/** What reloads after one log change with Home, Food and Progress visited, the widget, and the game cards. */
const reload = (now: number) => Promise.all([loadToday(DATE, now), loadToday(DATE, now), loadToday(DATE, now), loadToday(DATE, now), loadGame(now)])

describe('one read per change', () => {
  it('one water tap reads the day once and the whole history once, however many screens reload', async () => {
    await reload(NOW) // the screens are already showing
    await setWaterToday(250, NOW)
    sql.length = 0
    const [home, food, , widget, game] = await reload(NOW)

    expect(home.date).toBe(DATE)
    expect(game.day.water_ml).toBe(250)
    // The same read, not four equal ones.
    expect(food).toBe(home)
    expect(widget).toBe(home)
    // `habit_entries` is read only by the whole-history load.
    expect(sql.filter((q) => q.includes('FROM habit_entries'))).toHaveLength(1)
    // 75 statements and five history loads before the reads were shared; 21 and one after.
    expect(sql.length).toBeLessThanOrEqual(25)
  })

  it('a write is never answered from before it: the next read sees it', async () => {
    await setWaterToday(500, NOW)
    expect((await loadGame(NOW)).day.water_ml).toBe(500)
    await setWaterToday(750, NOW)
    expect((await loadGame(NOW)).day.water_ml).toBe(750)
  })

  it('a read is not reused on another day, or after a second', async () => {
    const before = await loadGame(NOW)
    expect(await loadGame(NOW + 500)).toBe(before)
    expect(await loadGame(NOW + 1500)).not.toBe(before)
    const lateNight = new Date(2026, 11, 5, 23, 59, 59, 900).getTime()
    const yesterday = await loadGame(lateNight)
    const today = await loadGame(lateNight + 200)
    expect(yesterday.today).toBe('2026-12-05')
    expect(today.today).toBe('2026-12-06')
  })
})
