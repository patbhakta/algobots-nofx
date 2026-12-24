import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react'
import type { ReactNode } from 'react'
import type { Strategy } from '../types'

const mocks = vi.hoisted(() => ({
  getStrategies: vi.fn(),
  fetch: vi.fn(),
}))

vi.mock('../contexts/AuthContext', () => ({
  useAuth: () => ({ token: 'test-token' }),
}))
vi.mock('../contexts/LanguageContext', () => ({
  useLanguage: () => ({ language: 'en' }),
}))
vi.mock('../lib/notify', () => ({
  notify: { success: vi.fn(), error: vi.fn() },
  confirmToast: vi.fn(),
}))
vi.mock('../lib/api', () => ({
  api: {
    getStrategies: mocks.getStrategies,
    getSymbols: vi.fn().mockResolvedValue({ symbols: [] }),
    getVergexDirectionChangeLeaderboard: vi
      .fn()
      .mockResolvedValue({ items: [] }),
    activateStrategy: vi.fn(),
  },
}))
vi.mock('../components/common/DeepVoidBackground', () => ({
  DeepVoidBackground: ({ children }: { children: ReactNode }) => (
    <div>{children}</div>
  ),
}))
vi.mock('../components/strategy/ArmGrid', () => ({ ArmGrid: () => null }))
vi.mock('../components/strategy/CoinflipStrategyCard', () => ({
  CoinflipStrategyCard: () => null,
}))
vi.mock('../components/strategy/PatBStrategyCard', () => ({
  PatBStrategyCard: () => null,
}))

import { StrategyStudioPage } from './StrategyStudioPage'

function makeStrategy(extraConfig: Record<string, unknown> = {}): Strategy {
  // Same live shape that crashed Create Autopilot: ai_config: {} + top level.
  return {
    id: 'strat-1',
    name: 'Claw402',
    description: 'desc',
    is_active: true,
    is_default: false,
    is_public: false,
    config_visible: false,
    created_at: '',
    updated_at: '',
    config: {
      strategy_type: 'ai_trading',
      ai_config: {},
      coin_source: { source_type: 'vergex_signal', static_coins: ['AAPL'] },
      indicators: { enable_raw_klines: true },
      risk_control: { max_margin_usage: 0.5 },
      ...extraConfig,
    },
  } as unknown as Strategy
}

function lastPutBody() {
  const call = mocks.fetch.mock.calls.find(
    ([url, init]) =>
      String(url).endsWith('/api/strategies/strat-1') && init?.method === 'PUT'
  )
  expect(call).toBeDefined()
  return JSON.parse(call![1].body as string)
}

beforeEach(() => {
  mocks.fetch.mockResolvedValue({ ok: true, json: async () => ({}) })
  vi.stubGlobal('fetch', mocks.fetch)
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.clearAllMocks()
})

describe('Strategy Studio prompt sections editor', () => {
  it('prefills empty and emits only the filled prompt_sections in the update payload', async () => {
    mocks.getStrategies.mockResolvedValue([makeStrategy()])
    render(<StrategyStudioPage />)

    const role = (await screen.findByLabelText(
      'Role definition'
    )) as HTMLTextAreaElement
    const frequency = screen.getByLabelText(
      'Trading frequency'
    ) as HTMLTextAreaElement
    const entry = screen.getByLabelText(
      'Entry standards'
    ) as HTMLTextAreaElement
    const decision = screen.getByLabelText(
      'Decision process'
    ) as HTMLTextAreaElement
    for (const box of [role, frequency, entry, decision]) {
      expect(box.value).toBe('')
    }

    fireEvent.change(role, { target: { value: 'You are a careful trader.' } })
    fireEvent.change(decision, { target: { value: '1) check 2) act' } })
    fireEvent.click(
      screen.getByRole('button', { name: /Save prompt sections/ })
    )

    await waitFor(() => expect(mocks.fetch).toHaveBeenCalled())
    const body = lastPutBody()
    expect(body.config.ai_config.prompt_sections).toEqual({
      role_definition: 'You are a careful trader.',
      decision_process: '1) check 2) act',
    })
    // Top-level fallback survived the empty ai_config.
    expect(body.config.ai_config.coin_source.static_coins).toEqual(['AAPL'])
    expect(body.config.ai_config.risk_control.max_margin_usage).toBe(0.5)
    expect(JSON.stringify(body.config.ai_config.prompt_sections)).not.toContain(
      'null'
    )
  })

  it('omits prompt_sections entirely when nothing was filled', async () => {
    mocks.getStrategies.mockResolvedValue([makeStrategy()])
    render(<StrategyStudioPage />)
    const role = await screen.findByLabelText('Role definition')
    fireEvent.change(role, { target: { value: 'x' } })
    fireEvent.change(role, { target: { value: '' } })
    fireEvent.click(
      screen.getByRole('button', { name: /Save prompt sections/ })
    )

    await waitFor(() => expect(mocks.fetch).toHaveBeenCalled())
    expect(lastPutBody().config.ai_config).not.toHaveProperty('prompt_sections')
  })

  it('prefills stored sections and sends "" for a cleared one', async () => {
    mocks.getStrategies.mockResolvedValue([
      makeStrategy({
        prompt_sections: {
          entry_standards: 'Only clean trends.',
          trading_frequency: 'Low',
        },
      }),
    ])
    render(<StrategyStudioPage />)
    const entry = (await screen.findByLabelText(
      'Entry standards'
    )) as HTMLTextAreaElement
    expect(entry.value).toBe('Only clean trends.')

    fireEvent.change(entry, { target: { value: '' } })
    fireEvent.click(
      screen.getByRole('button', { name: /Save prompt sections/ })
    )

    await waitFor(() => expect(mocks.fetch).toHaveBeenCalled())
    expect(lastPutBody().config.ai_config.prompt_sections).toEqual({
      trading_frequency: 'Low',
      entry_standards: '',
    })
  })
})
