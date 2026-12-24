import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  api: {
    getStrategies: vi.fn(),
    activateStrategy: vi.fn(),
    getDefaultStrategyConfig: vi.fn(),
    createStrategy: vi.fn(),
  },
}))
vi.mock('../api', () => ({ api: mocks.api }))

import { ensureClaw402Strategy } from './launchAutopilot'

describe('ensureClaw402Strategy', () => {
  beforeEach(() => vi.clearAllMocks())

  it('reuses the active vergex strategy when the API returns ai_config: {} with top-level coin_source', async () => {
    mocks.api.getStrategies.mockResolvedValue([
      {
        id: 'other',
        name: 'Something else',
        is_active: false,
        config: { ai_config: {} },
      },
      {
        id: 'live',
        name: 'Renamed strategy',
        is_active: true,
        config: {
          ai_config: {},
          coin_source: { source_type: 'vergex_signal' },
        },
      },
    ])

    await expect(ensureClaw402Strategy()).resolves.toBe('live')
    expect(mocks.api.createStrategy).not.toHaveBeenCalled()
    expect(mocks.api.activateStrategy).not.toHaveBeenCalled()
  })

  it('does not throw on strategies with missing config', async () => {
    mocks.api.getStrategies.mockResolvedValue([
      { id: 'c', name: 'claw402 legacy', is_active: false },
    ])
    await expect(ensureClaw402Strategy()).resolves.toBe('c')
    expect(mocks.api.activateStrategy).toHaveBeenCalledWith('c')
  })
})
