import { createError } from 'h3'
import OpenAI from 'openai'
import { z } from 'zod'
import { convertToHongKongTraditional } from './textConversion'
import { THEME_AI_PROMPT_LIST } from '../../shared/themes'
import type { Register } from '../../shared/types/entries'
import type { MultiCategorizationResult, DefinitionResult, ExampleResult, RegisterSuggestionResult } from './types'
import {
  getThinkingParams,
  resolveAiConfig,
  type AiConfigSource,
  type ResolvedAiConfig,
  type ThinkingOptions,
  type ThinkingParams
} from './aiProvider'

const getAiConfig = (): ResolvedAiConfig => resolveAiConfig(useRuntimeConfig() as AiConfigSource)

export const getOpenAIClient = () => {
  const runtimeConfig = useRuntimeConfig()
  let config: ResolvedAiConfig
  try {
    config = resolveAiConfig(runtimeConfig as AiConfigSource)
  } catch (error: any) {
    console.error('[AI] AI configuration error:', error?.message)
    throw createError({ statusCode: 503, message: error?.message || 'AI 服務未配置' })
  }

  if (!config.apiKey) {
    console.error(`[AI] ${config.apiKeyEnv} is not configured`)
    throw createError({ statusCode: 503, message: 'AI 服務暫時不可用，請稍後再試' })
  }

  return new OpenAI({
    baseURL: config.baseURL,
    apiKey: config.apiKey,
    timeout: 30_000,
    maxRetries: 1,
    ...(config.provider === 'openrouter'
      ? {
          defaultHeaders: {
            'HTTP-Referer': runtimeConfig.public.siteUrl,
            'X-Title': runtimeConfig.public.siteName
          }
        }
      : {})
  })
}

export const getLLMModel = () => getAiConfig().model

export const isThinkingSupported = () => getAiConfig().thinkingSupported

const withThinking = <T extends object>(params: T, options: ThinkingOptions = {}): T & Partial<ThinkingParams> => {
  const { thinkingSupported } = getAiConfig()
  return { ...params, ...getThinkingParams(thinkingSupported, options) }
}

export const createChatCompletion = (
  client: OpenAI,
  params: OpenAI.Chat.Completions.ChatCompletionCreateParamsNonStreaming,
  thinking: ThinkingOptions = {}
) => client.chat.completions.create(
  withThinking(params, thinking) as OpenAI.Chat.Completions.ChatCompletionCreateParamsNonStreaming
)

export const createChatCompletionStream = (
  client: OpenAI,
  params: OpenAI.Chat.Completions.ChatCompletionCreateParamsStreaming,
  signal?: AbortSignal
) => client.chat.completions.create(
  withThinking(params) as OpenAI.Chat.Completions.ChatCompletionCreateParamsStreaming,
  { signal }
)

// Zod validation schemas
const ThemeSchema = z.object({
  theme_id: z.number().min(60).max(498),
  explanation: z.string(),
  confidence: z.number().min(0).max(1)
})

const MultiThemeSchema = z.object({
  top_3_themes: z.array(ThemeSchema).length(3)
})

const DefinitionSchema = z.object({
  definition: z.string(),
  usage_notes: z.string(),
  formality_level: z.enum(['formal', 'neutral', 'informal', 'slang', 'vulgar']).optional(),
  frequency: z.enum(['common', 'uncommon', 'rare', 'obsolete']).optional()
})

const ExampleSchema = z.object({
  examples: z.array(z.object({
    sentence: z.string(),
    explanation: z.string(),
    scenario: z.string()
  }))
})

const RegisterSchema = z.object({
  register: z.enum(['口語', '書面', '粗俗', '文雅', '中性']),
  explanation: z.string(),
  confidence: z.number().min(0).max(1)
})

// Theme categorization function
export async function categorizeExpression(
  expression: string,
  context?: string,
  referenceExpressions?: Array<{
    text: string
    definition?: string
    usage_notes?: string
    region: string
  }>
): Promise<MultiCategorizationResult> {
  try {
    const openai = getOpenAIClient()

    let referenceText = ''
    if (referenceExpressions && referenceExpressions.length > 0) {
      referenceText = `

**參考相關詞條的主題分類**：
${referenceExpressions.map((ref, index) => `
${index + 1}. ${ref.text}: ${ref.definition || ''}
   (可作為分類參考，但請為當前表達選擇最準確的分類)`).join('')}
`
    }

    const prompt = `請分析以下粵語表達，從上述三級主題分類中選擇最合適的**三個**分類（按可能性排序）。

表達：${expression}
${context ? `語境：${context}` : ''}${referenceText}

請仔細分析表達的核心含義，選出最準確的三個三級分類ID。
考慮因素：
1. 表達的字面意思和引申含義
2. 使用場合和語境
3. 粵語的文化特色
4. 詞性和語法功能

請返回JSON格式，包含一個 "top_3_themes" 陣列，每個元素包含：
- theme_id: 選擇的三級主題ID (60-498之間)
- explanation: 分類理由的詳細説明
- confidence: 置信度 (0-1之間，1表示非常確定)

請確保三個 theme_id 互不相同，第一個為最可能的結果。

${THEME_AI_PROMPT_LIST}`

    const completion = await createChatCompletion(openai, {
      model: getLLMModel(),
      messages: [
        {
          role: 'system',
          content: '你是一個粵語分類專家，精通粵語語言學分類體系。請根據表達的核心含義選擇最準確的三級分類。'
        },
        {
          role: 'user',
          content: prompt
        }
      ],
      response_format: { type: 'json_object' },
      temperature: 0.2
    }, { enabled: false })

    const result = completion.choices[0]?.message?.content
    if (!result) {
      throw new Error('No response from AI')
    }

    const parsed = MultiThemeSchema.parse(JSON.parse(result))

    return {
      suggestions: parsed.top_3_themes.map(t => ({
        themeId: t.theme_id,
        explanation: convertToHongKongTraditional(t.explanation),
        confidence: t.confidence
      }))
    }
  } catch (error: any) {
    if (error?.statusCode) throw error
    console.error('Error categorizing expression:', error)
    throw createError({
      statusCode: 502,
      message: 'AI 主題分類服務暫時異常，請稍後再試'
    })
  }
}

// Definition generation function
export async function generateDefinitions(
  expression: string,
  region: string = '香港',
  context?: string,
  referenceExpressions?: Array<{
    text: string
    definition?: string
    usage_notes?: string
    region: string
  }>
): Promise<DefinitionResult> {
  try {
    const openai = getOpenAIClient()

    let referenceText = ''
    if (referenceExpressions && referenceExpressions.length > 0) {
      referenceText = `

**參考相關詞條**（作為生成釋義的參考）：
${referenceExpressions.map((ref, index) => `
${index + 1}. 詞條: ${ref.text} (${ref.region})
   釋義: ${ref.definition || '無'}
   用法: ${ref.usage_notes || '無'}`).join('')}

請參考以上詞條的釋義風格和用法説明，但要確保為當前表達生成獨特和準確的內容。`
    }

    const prompt = `請為以下${region}粵語表達生成釋義和使用説明。

表達：${expression}
地區：${region}
${context ? `語境：${context}` : ''}${referenceText}

請提供：
1. definition: 清晰準確的釋義
2. usage_notes: 使用説明，包括語境、注意事項等
3. formality_level: 正式程度 (formal/neutral/informal/slang/vulgar，可選)
4. frequency: 使用頻率 (common/uncommon/rare/obsolete，可選)

考慮因素：
- 字面意思和引申含義
- 使用場合和語境限制
- 地區特色和文化背景
- 語言的正式程度和社會接受度
- 在當地的使用頻率

請返回JSON格式。`

    const completion = await createChatCompletion(openai, {
      model: getLLMModel(),
      messages: [
        {
          role: 'system',
          content: '你是一個資深的粵語語言學家，對各地粵語方言都有深入研究。請提供準確、全面的釋義和使用説明。'
        },
        {
          role: 'user',
          content: prompt
        }
      ],
      response_format: { type: 'json_object' },
      temperature: 0.4
    }, { enabled: false })

    const result = completion.choices[0]?.message?.content
    if (!result) {
      throw new Error('No response from AI')
    }

    const parsed = DefinitionSchema.parse(JSON.parse(result))

    return {
      definition: convertToHongKongTraditional(parsed.definition),
      usageNotes: convertToHongKongTraditional(parsed.usage_notes),
      formalityLevel: parsed.formality_level,
      frequency: parsed.frequency
    }
  } catch (error: any) {
    if (error?.statusCode) throw error
    console.error('Error generating definitions:', error)
    throw createError({
      statusCode: 502,
      message: 'AI 釋義生成服務暫時異常，請稍後再試'
    })
  }
}

export async function generateRegisterSuggestion(
  expression: string,
  region: string = '香港',
  definition?: string,
  usageNotes?: string,
  context?: string,
  referenceExpressions?: Array<{
    text: string
    definition?: string
    usage_notes?: string
    region: string
    register?: Register
  }>
): Promise<RegisterSuggestionResult> {
  try {
    const openai = getOpenAIClient()

    let referenceText = ''
    if (referenceExpressions && referenceExpressions.length > 0) {
      referenceText = `

**參考相關詞條的語域**：
${referenceExpressions.map((ref, index) => `
${index + 1}. 詞條: ${ref.text} (${ref.region})
   釋義: ${ref.definition || '無'}
   用法: ${ref.usage_notes || '無'}
   語域: ${ref.register || '未標註'}`).join('')}

請參考以上詞條，但要為當前表達選擇最準確的語域。`
    }

    const prompt = `請判斷以下${region}粵語表達的語域。

表達：${expression}
地區：${region}
${definition ? `釋義：${definition}` : ''}
${usageNotes ? `用法説明：${usageNotes}` : ''}
${context ? `語境：${context}` : ''}${referenceText}

只能從以下五個語域中選擇一個：
- 口語：日常口頭交流常用，不一定適合正式書面語
- 書面：較常見於書面表述或較正式記錄
- 粗俗：帶粗鄙、冒犯、髒話或不雅色彩
- 文雅：較斯文、典雅、委婉或禮貌
- 中性：沒有明顯口語、書面、粗俗或文雅傾向

考慮因素：
1. 詞語本身的社會接受度
2. 使用場合是否正式
3. 是否帶粗俗、貶損或冒犯意味
4. 是否主要出現在口頭或書面語境
5. 當地粵語使用習慣

請返回JSON格式，包含：
- register: 必須是「口語」「書面」「粗俗」「文雅」「中性」其中一個
- explanation: 判斷理由
- confidence: 置信度（0-1之間）`

    const completion = await createChatCompletion(openai, {
      model: getLLMModel(),
      messages: [
        {
          role: 'system',
          content: '你是一個粵語語域判斷專家，熟悉粵語詞彙在口語、書面、粗俗、文雅、中性等語域中的使用。請只輸出指定JSON格式。'
        },
        {
          role: 'user',
          content: prompt
        }
      ],
      response_format: { type: 'json_object' },
      temperature: 0.2
    }, { enabled: false })

    const result = completion.choices[0]?.message?.content
    if (!result) {
      throw new Error('No response from AI')
    }

    const parsed = RegisterSchema.parse(JSON.parse(result))

    return {
      register: parsed.register,
      explanation: convertToHongKongTraditional(parsed.explanation),
      confidence: parsed.confidence
    }
  } catch (error: any) {
    if (error?.statusCode) throw error
    console.error('Error generating register suggestion:', error)
    throw createError({
      statusCode: 502,
      message: 'AI 語域判斷服務暫時異常，請稍後再試'
    })
  }
}

// Example generation function
export async function generateExamples(
  expression: string,
  definition: string,
  region: string = '香港'
): Promise<ExampleResult[]> {
  try {
    const openai = getOpenAIClient()

    const prompt = `請為以下${region}粵語表達生成3個生動、實用的例句。

表達：${expression}
釋義：${definition}
地區：${region}

要求：
1. 例句要自然、地道，符合當地語言習慣
2. 涵蓋不同的使用場景
3. 體現表達的核心含義
4. 包含適當的語境信息

每個例句需要包含：
- sentence: 完整的例句
- explanation: 例句的中文解釋
- scenario: 使用場景描述

請返回JSON格式。`

    const completion = await createChatCompletion(openai, {
      model: getLLMModel(),
      messages: [
        {
          role: 'system',
          content: '你是一個粵語教學專家，善於創造生動實用的例句幫助學習者理解粵語表達。'
        },
        {
          role: 'user',
          content: prompt
        }
      ],
      response_format: { type: 'json_object' },
      temperature: 0.6
    }, { enabled: false })

    const result = completion.choices[0]?.message?.content
    if (!result) {
      throw new Error('No response from AI')
    }

    const parsed = ExampleSchema.parse(JSON.parse(result))

    return parsed.examples.map(example => ({
      sentence: convertToHongKongTraditional(example.sentence),
      explanation: convertToHongKongTraditional(example.explanation),
      scenario: convertToHongKongTraditional(example.scenario)
    }))
  } catch (error: any) {
    if (error?.statusCode) throw error
    console.error('Error generating examples:', error)
    throw createError({
      statusCode: 502,
      message: 'AI 例句生成服務暫時異常，請稍後再試'
    })
  }
}
