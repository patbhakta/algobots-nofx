import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'
import type { Strategy } from '../../types'

const mocks = vi.hoisted(() => ({ get: vi.fn() }))
vi.mock('../../lib/httpClient', () => ({
  httpClient: { get: mocks.get },
}))
vi.mock('../../contexts/LanguageContext', () => ({
  useLanguage: () => ({ language: 'en' }),
}))

import { TraderConfigModal, getStrategyAIConfig } from './TraderConfigModal'

// Shape returned by GET /api/strategies on the deployed preview: empty
// ai_config, real values at the top level of config.
const liveStrategy = {
  id: 'strat-1',
  name: 'Claw402',
  description: '',
  is_active: true,
  is_default: false,
  is_public: false,
  config_visible: false,
  created_at: '',
  updated_at: '',
  config: {
    strategy_type: 'ai_trading',
    ai_config: {},
    coin_source: { source_type: 'vergex_signal' },
    indicators: { enable_raw_klines: true },
    risk_control: { max_margin_usage: 0.5 },
  },
} as unknown as Strategy

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

describe('getStrategyAIConfig (Create Autopilot crash regression)', () => {
  it('handles {ai_config: {}, coin_source at top level} without throwing', () => {
    let resolved: ReturnType<typeof getStrategyAIConfig> = null
    expect(() => {
      resolved = getStrategyAIConfig(liveStrategy)
    }).not.toThrow()
    expect(resolved).not.toBeNull()
    expect(resolved!.coin_source?.source_type).toBe('vergex_signal')
    expect(resolved!.risk_control?.max_margin_usage).toBe(0.5)
  })

  it('returns null for a strategy with no AI config at all', () => {
    expect(
      getStrategyAIConfig({
        ...liveStrategy,
        config: { ai_config: {} },
      } as unknown as Strategy)
    ).toBeNull()
  })
})

describe('TraderConfigModal strategy preview', () => {
  it('renders the live API shape instead of crashing the error boundary', async () => {
    mocks.get.mockResolvedValue({
      success: true,
      data: { strategies: [liveStrategy] },
    })
    render(
      <TraderConfigModal
        isOpen
        onClose={() => {}}
        availableModels={[]}
        availableExchanges={[]}
      />
    )
    expect(await screen.findByText(/Vergex signal board/)).toBeInTheDocument()
    expect(screen.getByText(/50\s*%/)).toBeInTheDocument()
  })

  it('shows "-" when coin_source is missing everywhere', async () => {
    mocks.get.mockResolvedValue({
      success: true,
      data: {
        strategies: [
          {
            ...liveStrategy,
            config: { ai_config: {}, risk_control: { max_margin_usage: 0.9 } },
          },
        ],
      },
    })
    render(
      <TraderConfigModal
        isOpen
        onClose={() => {}}
        availableModels={[]}
        availableExchanges={[]}
      />
    )
    expect(await screen.findByText(/90\s*%/)).toBeInTheDocument()
  })
})
