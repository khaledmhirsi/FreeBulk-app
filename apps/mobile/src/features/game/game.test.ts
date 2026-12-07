import { describe, expect, it, vi } from 'vitest'
import { migrate } from '@nutai/db-adapter'
import { openMemoryDb } from '@nutai/db-adapter/node'
import { onLogChanged, type LogChange } from '../../data/events'

const NOW = new Date(2026, 11, 7, 19, 40).getTime()
const TODAY = '2026-12-07'
const PAST = '2026-12-05'

const h = openMemoryDb()
await migrate(h, NOW)

vi.mock('../../data/repo', () => ({
  db: async () => h,
  setting: async (key: string, fallback = '') => (await h.get<{ value: string }>('SELECT value FROM settings WHERE key = ?', [key]))?.value ?? fallback,
  putSetting: async (key: string, value: string) => void (await h.run('INSERT OR REPLACE INTO settings (key, value) VALUES (?,?)', [key, value])),
}))
vi.mock('../../health/store', () => ({ HEALTH_PLATFORM: false, readToday: async () => null }))

const { setWaterDay, setWaterToday, toggleCreatine } = await import('./game')

const changes: LogChange[] = []
onLogChanged((c) => changes.push(c))
const ml = async (date: string) =>
  (await h.get<{ n: number }>('SELECT COALESCE(SUM(ml), 0) AS n FROM water_entries WHERE local_date = ?', [date]))?.n
const rows = async (date: string) =>
  (await h.all('SELECT habit FROM habit_entries WHERE local_date = ?', [date])).length

describe('water and creatine write the day they are given', () => {
  it('setWaterDay writes a past day and leaves today alone', async () => {
    await h.run('INSERT INTO water_entries (local_date, ml, logged_at) VALUES (?,?,?)', [TODAY, 750, NOW])
    changes.length = 0
    await setWaterDay(PAST, 500, NOW)
    expect(await ml(PAST)).toBe(500)
    expect(await ml(TODAY)).toBe(750)
    expect(changes).toEqual(['habit'])
  })

  it('zero clears the day', async () => {
    await setWaterDay(PAST, 0, NOW)
    expect(await h.all('SELECT 1 FROM water_entries WHERE local_date = ?', [PAST])).toHaveLength(0)
  })

  it('toggleCreatine ticks and unticks the given day only', async () => {
    expect(await toggleCreatine(PAST, NOW)).toBe(true)
    expect(await rows(PAST)).toBe(1)
    expect(await rows(TODAY)).toBe(0)
    expect(await toggleCreatine(PAST, NOW)).toBe(false)
    expect(await rows(PAST)).toBe(0)
  })

  it('setWaterToday writes today', async () => {
    await setWaterToday(250, NOW)
    expect(await ml(TODAY)).toBe(250)
  })
})
