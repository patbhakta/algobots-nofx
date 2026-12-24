import type {
  AIStrategyConfig,
  PromptSectionsConfig,
  StrategyConfig,
} from '../types'

/**
 * Normalisation helpers for strategy configs returned by GET /api/strategies.
 *
 * The API can return `ai_config: {}` (an empty object) alongside top-level
 * legacy fields (coin_source / indicators / risk_control / ...). An empty
 * ai_config is truthy, so naive `config.ai_config || fallback` logic picks the
 * empty object and later `aiConfig.coin_source.source_type` throws — which is
 * what crashed the Create Autopilot flow (/traders?view=autopilot).
 */

export type ResolvedAIConfig = Partial<AIStrategyConfig>

const AI_KEYS = [
  'coin_source',
  'indicators',
  'risk_control',
  'prompt_sections',
  'custom_prompt',
] as const

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

function hasValue(value: unknown): boolean {
  if (value === undefined || value === null) return false
  if (isPlainObject(value)) return Object.keys(value).length > 0
  return true
}

/**
 * Resolve the effective AI config of a strategy: per key, prefer a non-empty
 * value from `ai_config`, otherwise fall back to the top-level legacy field.
 * Returns null when neither location carries anything.
 */
export function resolveAIConfig(
  config: StrategyConfig | null | undefined
): ResolvedAIConfig | null {
  if (!isPlainObject(config)) return null
  const nested = isPlainObject(config.ai_config) ? config.ai_config : undefined
  const result: Record<string, unknown> = {}
  for (const key of AI_KEYS) {
    const nestedValue = nested?.[key]
    const topValue = config[key]
    if (hasValue(nestedValue)) result[key] = nestedValue
    else if (hasValue(topValue)) result[key] = topValue
  }
  return Object.keys(result).length > 0 ? (result as ResolvedAIConfig) : null
}

/** Human label for a coin source; '-' when unknown or missing. */
export function coinSourceLabel(sourceType: string | null | undefined): string {
  switch (sourceType) {
    case 'static':
      return 'Fixed US stocks'
    case 'vergex_signal':
      return 'Vergex signal board'
    case 'hyper_rank':
      return 'Claw402 board'
    case 'hyper_all':
      return 'Hyperliquid all markets'
    case 'hyper_main':
      return 'Hyperliquid main markets'
    case 'ai500':
      return 'AI500'
    case 'oi_top':
      return 'OI Top'
    case 'oi_low':
      return 'OI Low'
    default:
      return '-'
  }
}

export const PROMPT_SECTION_KEYS = [
  'role_definition',
  'trading_frequency',
  'entry_standards',
  'decision_process',
] as const

export type PromptSectionKey = (typeof PROMPT_SECTION_KEYS)[number]

/**
 * Editing-state normaliser: keep only string keys with content. Returns
 * undefined when nothing is left so empty sections never become `{}`.
 */
export function compactPromptSections(
  sections: PromptSectionsConfig | null | undefined
): PromptSectionsConfig | undefined {
  if (!isPlainObject(sections)) return undefined
  const out: PromptSectionsConfig = {}
  for (const key of PROMPT_SECTION_KEYS) {
    const value = sections[key]
    if (typeof value === 'string' && value !== '') out[key] = value
  }
  return Object.keys(out).length > 0 ? out : undefined
}

/**
 * Build the prompt_sections value for the PUT /api/strategies/:id payload.
 *
 * - Sends only keys the user filled (non-blank). Never sends null.
 * - The backend merges the patch over the stored config, so an omitted key
 *   keeps its old value. A key that was stored before and is now blank is
 *   therefore sent as "" (explicit clear; the engine then uses its default).
 * - Returns undefined when there is nothing to send.
 */
export function buildPromptSectionsPayload(
  edited: PromptSectionsConfig | null | undefined,
  stored: PromptSectionsConfig | null | undefined
): PromptSectionsConfig | undefined {
  const out: PromptSectionsConfig = {}
  for (const key of PROMPT_SECTION_KEYS) {
    const value = isPlainObject(edited) ? edited[key] : undefined
    const previous = isPlainObject(stored) ? stored[key] : undefined
    if (typeof value === 'string' && value.trim() !== '') {
      out[key] = value
    } else if (typeof previous === 'string' && previous.trim() !== '') {
      out[key] = ''
    }
  }
  return Object.keys(out).length > 0 ? out : undefined
}
