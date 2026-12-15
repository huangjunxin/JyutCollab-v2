import { describe, expect, it } from 'vitest'
import { getThinkingParams, resolveAiConfig } from '../aiProvider'

describe('resolveAiConfig', () => {
  it('defaults to DeepSeek flash', () => {
    const config = resolveAiConfig({ deepseekApiKey: 'sk-deepseek' })

    expect(config).toMatchObject({
      provider: 'deepseek',
      baseURL: 'https://api.deepseek.com',
      model: 'deepseek-flash',
      apiKey: 'sk-deepseek',
      apiKeyEnv: 'DEEPSEEK_API_KEY',
      thinkingSupported: true
    })
  })

  it('keeps the legacy OpenRouter configuration working', () => {
    const config = resolveAiConfig({
      aiProvider: 'openrouter',
      openrouterApiKey: 'sk-or-test',
      openrouterModel: 'deepseek/deepseek-v4-flash'
    })

    expect(config).toMatchObject({
      provider: 'openrouter',
      baseURL: 'https://openrouter.ai/api/v1',
      model: 'deepseek/deepseek-v4-flash',
      apiKey: 'sk-or-test',
      apiKeyEnv: 'OPENROUTER_API_KEY',
      thinkingSupported: false
    })
  })

  it('falls back to OpenRouter when only the legacy key is configured', () => {
    const config = resolveAiConfig({ openrouterApiKey: 'sk-or-legacy' })

    expect(config).toMatchObject({
      provider: 'openrouter',
      baseURL: 'https://openrouter.ai/api/v1',
      model: 'deepseek-v4-flash',
      apiKey: 'sk-or-legacy',
      apiKeyEnv: 'OPENROUTER_API_KEY'
    })
  })

  it('falls back to OpenRouter when AI_PROVIDER is blank', () => {
    expect(resolveAiConfig({ aiProvider: '  ', openrouterApiKey: 'sk-or-legacy' }).provider).toBe('openrouter')
  })

  it('keeps an explicit DeepSeek provider even without a DeepSeek key', () => {
    const config = resolveAiConfig({ aiProvider: 'deepseek', openrouterApiKey: 'sk-or-legacy' })

    expect(config.provider).toBe('deepseek')
    expect(config.apiKey).toBe('')
  })

  it('prefers a configured DeepSeek key over the legacy OpenRouter fallback', () => {
    const config = resolveAiConfig({ deepseekApiKey: 'sk-deepseek', openrouterApiKey: 'sk-or-legacy' })

    expect(config.provider).toBe('deepseek')
    expect(config.apiKey).toBe('sk-deepseek')
  })

  it('prefers AI_API_KEY over the legacy OpenRouter fallback', () => {
    const config = resolveAiConfig({ aiApiKey: 'sk-generic', openrouterApiKey: 'sk-or-legacy' })

    expect(config.provider).toBe('deepseek')
    expect(config.apiKey).toBe('sk-generic')
  })

  it('prefers explicit AI_* overrides over provider presets', () => {
    const config = resolveAiConfig({
      aiProvider: 'custom',
      aiBaseUrl: 'https://ai-gateway.example.com/v1',
      aiApiKey: 'sk-custom',
      aiModel: 'custom-flash'
    })

    expect(config).toMatchObject({
      provider: 'custom',
      baseURL: 'https://ai-gateway.example.com/v1',
      apiKey: 'sk-custom',
      model: 'custom-flash',
      apiKeyEnv: 'AI_API_KEY',
      thinkingSupported: false
    })
  })

  it('supports DeepSeek thinking params for custom DeepSeek endpoints', () => {
    const config = resolveAiConfig({
      aiProvider: 'custom',
      aiBaseUrl: 'https://api.deepseek.com',
      aiApiKey: 'sk-custom',
      aiModel: 'deepseek-flash'
    })

    expect(config.thinkingSupported).toBe(true)
  })

  it('does not treat other provider endpoints as DeepSeek thinking endpoints', () => {
    expect(resolveAiConfig({ aiProvider: 'openai', openaiApiKey: 'sk-openai' }).thinkingSupported).toBe(false)
    expect(resolveAiConfig({
      aiProvider: 'custom',
      aiBaseUrl: 'https://gateway.example.com/v1',
      aiApiKey: 'sk-custom',
      aiModel: 'custom-flash'
    }).thinkingSupported).toBe(false)
    expect(resolveAiConfig({
      aiProvider: 'custom',
      aiBaseUrl: 'https://api.deepseek.com.example.com/v1',
      aiApiKey: 'sk-custom',
      aiModel: 'custom-flash'
    }).thinkingSupported).toBe(false)
  })

  it('rejects unknown providers', () => {
    expect(() => resolveAiConfig({ aiProvider: 'unknown-provider' })).toThrow('不支援的 AI 供應商')
  })

  it('requires a base URL and model for custom providers', () => {
    expect(() => resolveAiConfig({ aiProvider: 'custom' })).toThrow('AI 服務配置不完整')
  })

  it('returns an empty api key when nothing is configured', () => {
    expect(resolveAiConfig().apiKey).toBe('')
  })
})

describe('getThinkingParams', () => {
  it('enables high-effort thinking for DeepSeek', () => {
    expect(getThinkingParams(true)).toEqual({
      thinking: { type: 'enabled' },
      reasoning_effort: 'high'
    })
  })

  it('disables thinking for JSON assistance calls', () => {
    expect(getThinkingParams(true, { enabled: false })).toEqual({
      thinking: { type: 'disabled' }
    })
  })

  it('omits DeepSeek-only fields for other providers', () => {
    expect(getThinkingParams(false)).toEqual({})
    expect(getThinkingParams(false, { enabled: false })).toEqual({})
  })
})
