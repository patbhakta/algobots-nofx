import { describe, expect, it } from 'vitest'
import type { StrategyConfig } from '../types'
import {
  buildPromptSectionsPayload,
  coinSourceLabel,
  compactPromptSections,
  resolveAIConfig,
} from './strategyConfig'

// Shape verified live on the deployed preview: empty ai_config plus the real
// values at the top level of config.
const liveShape = {
  strategy_type: 'ai_trading',
  ai_config: {},
  coin_source: { source_type: 'vergex_signal', use_ai500: false },
  indicators: { enable_raw_klines: true },
  risk_control: { max_margin_usage: 0.5 },
} as unknown as StrategyConfig

describe('resolveAIConfig', () => {
  it('treats ai_config: {} as absent and falls back to top-level fields', () => {
    const resolved = resolveAIConfig(liveShape)
    expect(resolved?.coin_source?.source_type).toBe('vergex_signal')
    expect(resolved?.risk_control?.max_margin_usage).toBe(0.5)
    expect(resolved?.indicators?.enable_raw_klines).toBe(true)
  })

  it('prefers nested values and fills missing sub-objects from the top level', () => {
    const resolved = resolveAIConfig({
      ai_config: {
        coin_source: { source_type: 'ai500' },
        risk_control: {},
      },
      risk_control: { max_margin_usage: 0.7 },
      prompt_sections: { role_definition: 'top-level role' },
    } as unknown as StrategyConfig)
    expect(resolved?.coin_source?.source_type).toBe('ai500')
    expect(resolved?.risk_control?.max_margin_usage).toBe(0.7)
    expect(resolved?.prompt_sections?.role_definition).toBe('top-level role')
  })

  it('returns null when there is no AI config anywhere', () => {
    expect(
      resolveAIConfig({ ai_config: {} } as unknown as StrategyConfig)
    ).toBeNull()
    expect(resolveAIConfig(undefined)).toBeNull()
    expect(resolveAIConfig(null)).toBeNull()
  })

  it('does not throw when coin_source is missing entirely', () => {
    const resolved = resolveAIConfig({
      ai_config: {},
      risk_control: { max_margin_usage: 0.9 },
    } as unknown as StrategyConfig)
    expect(resolved?.coin_source).toBeUndefined()
    expect(coinSourceLabel(resolved?.coin_source?.source_type)).toBe('-')
  })
})

describe('coinSourceLabel', () => {
  it('maps known sources and falls back to "-"', () => {
    expect(coinSourceLabel('vergex_signal')).toBe('Vergex signal board')
    expect(coinSourceLabel('oi_top')).toBe('OI Top')
    expect(coinSourceLabel(undefined)).toBe('-')
    expect(coinSourceLabel('something_new')).toBe('-')
  })
})

describe('prompt sections helpers', () => {
  it('compactPromptSections drops empty keys and returns undefined when nothing is left', () => {
    expect(
      compactPromptSections({ role_definition: 'r', entry_standards: '' })
    ).toEqual({ role_definition: 'r' })
    expect(compactPromptSections({ role_definition: '' })).toBeUndefined()
    expect(compactPromptSections(undefined)).toBeUndefined()
  })

  it('buildPromptSectionsPayload sends only filled keys and never null', () => {
    const payload = buildPromptSectionsPayload(
      { role_definition: 'Role', trading_frequency: '   ' },
      undefined
    )
    expect(payload).toEqual({ role_definition: 'Role' })
    expect(buildPromptSectionsPayload({}, undefined)).toBeUndefined()
    expect(buildPromptSectionsPayload(undefined, {})).toBeUndefined()
  })

  it('buildPromptSectionsPayload clears previously stored keys with "" (backend merges)', () => {
    expect(
      buildPromptSectionsPayload(
        { decision_process: 'new' },
        { entry_standards: 'old', decision_process: 'older' }
      )
    ).toEqual({ entry_standards: '', decision_process: 'new' })
  })
})
