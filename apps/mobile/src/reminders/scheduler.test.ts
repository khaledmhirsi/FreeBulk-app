import { describe, expect, it, vi } from 'vitest'

/** The scheduler against a stand-in notification centre: two plans that overlap must not leave the older one's reminder behind. */

const held = new Set<string>()
const tick = () => new Promise((r) => setTimeout(r, 0))
vi.mock('expo-notifications', () => ({
  SchedulableTriggerInputTypes: { DATE: 'date' },
  setNotificationHandler: () => undefined,
  getAllScheduledNotificationsAsync: async () => (await tick(), [...held].map((identifier) => ({ identifier }))),
  cancelScheduledNotificationAsync: async (id: string) => (await tick(), void held.delete(id)),
  scheduleNotificationAsync: async (r: { identifier: string }) => (await tick(), void held.add(r.identifier)),
}))
vi.mock('../data/repo', () => ({
  currentGoal: async () => null,
  db: async () => ({}),
  loadPreferences: async () => ({ remindersEnabled: true, suppressNudges: false }),
  putSetting: async () => undefined,
  setting: async () => '',
}))
vi.mock('./permission-core', () => ({ resolvePermission: async () => 'granted' }))
/** What each run plans, in the order the runs start: lunch is still open for the first, logged for the second. */
const plans = [[{ id: 'lunch', title: 'Lunch', body: '', fireAt: new Date(0) }], []]
vi.mock('./plan-core', () => ({
  advanceLedger: () => ({ planned: [], sent: [] }),
  parseLedger: () => ({ planned: [], sent: [] }),
  reminderInputsCore: async () => ({}),
  planReminders: () => plans.shift() ?? [],
}))

const { syncReminders } = await import('./scheduler')

describe('syncReminders', () => {
  it('two plans started together run one after the other, so a slot just logged keeps no reminder', async () => {
    await Promise.all([syncReminders(1), syncReminders(2)])
    expect([...held]).toEqual([])
  })
})
