export type AiProvider = 'deepseek' | 'openrouter' | 'openai' | 'custom'

interface ProviderPreset {
  baseURL: string
  model: string
  apiKeyEnv: string
}

export interface AiConfigSource {
  aiProvider?: string
  aiBaseUrl?: string
  aiApiKey?: string
  aiModel?: string
  deepseekApiKey?: string
  openrouterApiKey?: string
  openrouterModel?: string
  openaiApiKey?: string
}

export interface ResolvedAiConfig {
  provider: AiProvider
  baseURL: string
  apiKey: string
  apiKeyEnv: string
  model: string
  thinkingSupported: boolean
}

export interface ThinkingParams {
  thinking: { type: 'enabled' | 'disabled' }
  reasoning_effort: 'high'
}

export interface ThinkingOptions {
  enabled?: boolean
}

export const DEFAULT_AI_PROVIDER: AiProvider = 'deepseek'

const DEEPSEEK_HOST = 'api.deepseek.com'

const PROVIDER_PRESETS: Record<string, ProviderPreset> = {
  deepseek: {
    baseURL: 'https://api.deepseek.com',
    model: 'deepseek-flash',
    apiKeyEnv: 'DEEPSEEK_API_KEY'
  },
  openrouter: {
    baseURL: 'https://openrouter.ai/api/v1',
    model: 'deepseek-v4-flash',
    apiKeyEnv: 'OPENROUTER_API_KEY'
  },
  openai: {
    baseURL: 'https://api.openai.com/v1',
    model: 'gpt-4o-mini',
    apiKeyEnv: 'OPENAI_API_KEY'
  }
}

const PROVIDER_API_KEY_FIELDS: Record<string, keyof AiConfigSource> = {
  deepseek: 'deepseekApiKey',
  openrouter: 'openrouterApiKey',
  openai: 'openaiApiKey'
}

const isDeepSeekEndpoint = (baseURL: string) => {
  try {
    const hostname = new URL(baseURL).hostname.toLowerCase()
    return hostname === DEEPSEEK_HOST || hostname.endsWith(`.${DEEPSEEK_HOST}`)
  } catch {
    return false
  }
}

const resolveProviderName = (config: AiConfigSource, explicitProvider?: string) => {
  if (explicitProvider) return explicitProvider
  const hasGenericKey = Boolean(config.aiApiKey?.trim())
  const hasDeepSeekKey = Boolean(String(config.deepseekApiKey ?? '').trim())
  const hasOpenRouterKey = Boolean(String(config.openrouterApiKey ?? '').trim())
  return !hasGenericKey && !hasDeepSeekKey && hasOpenRouterKey ? 'openrouter' : DEFAULT_AI_PROVIDER
}

export const resolveAiConfig = (config: AiConfigSource = {}): ResolvedAiConfig => {
  const provider = resolveProviderName(config, config.aiProvider?.trim().toLowerCase())
  const preset = PROVIDER_PRESETS[provider]

  if (!preset && provider !== 'custom') {
    throw new Error(`不支援的 AI 供應商：${provider}`)
  }

  const keyField = PROVIDER_API_KEY_FIELDS[provider]
  const baseURL = config.aiBaseUrl?.trim() || preset?.baseURL || ''
  const apiKey = config.aiApiKey?.trim()
    || (keyField ? String(config[keyField] ?? '').trim() : '')
  const model = config.aiModel?.trim()
    || (provider === 'openrouter' ? config.openrouterModel?.trim() : undefined)
    || preset?.model
    || ''

  if (!baseURL || !model) {
    throw new Error('AI 服務配置不完整：請設定 AI_BASE_URL 與 AI_MODEL')
  }

  return {
    provider: provider as AiProvider,
    baseURL,
    apiKey: apiKey || '',
    apiKeyEnv: preset?.apiKeyEnv || 'AI_API_KEY',
    model,
    thinkingSupported: provider === 'deepseek' || isDeepSeekEndpoint(baseURL)
  }
}

export const getThinkingParams = (
  thinkingSupported: boolean,
  options: ThinkingOptions = {}
): Partial<ThinkingParams> => {
  if (!thinkingSupported) return {}
  if (options.enabled === false) return { thinking: { type: 'disabled' } }
  return { thinking: { type: 'enabled' }, reasoning_effort: 'high' }
}
