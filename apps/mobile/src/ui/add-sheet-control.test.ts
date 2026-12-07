import { beforeEach, describe, expect, it, vi } from 'vitest'

const push = vi.fn()
const hasKey = vi.fn()
vi.mock('expo-router', () => ({ router: { push: (...a: unknown[]) => push(...a) }, useFocusEffect: vi.fn() }))
vi.mock('../scan/orchestrator', () => ({ canDescribeWithAi: () => hasKey() }))

const { openAddMenu } = await import('./add-sheet-control')
const { logSlot, setLogSlot } = await import('../data/log-slot')
const settle = () => new Promise((r) => setTimeout(r, 0))

describe('openAddMenu with no Add sheet on screen (the weekly review before it had one)', () => {
  beforeEach(() => {
    push.mockClear()
    hasKey.mockResolvedValue(false)
  })

  it('opens the camera instead of doing nothing, without Photo Scan', async () => {
    openAddMenu()
    await settle()
    expect(push).toHaveBeenCalledWith('/camera')
  })

  it('opens the camera for a chosen meal too', async () => {
    openAddMenu('lunch')
    await settle()
    expect(push).toHaveBeenCalledWith('/camera')
  })

  it('drops a meal chosen earlier, so the camera logs to the clock', async () => {
    setLogSlot('dinner')
    openAddMenu()
    await settle()
    expect(push).toHaveBeenCalledWith('/camera')
    expect(logSlot()).toBeNull()
  })

  it('a failed key read still opens the camera', async () => {
    hasKey.mockRejectedValue(new Error('keychain'))
    openAddMenu()
    await settle()
    expect(push).toHaveBeenCalledWith('/camera')
  })
})
