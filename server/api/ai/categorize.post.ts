import { z } from 'zod'
import { AISuggestion } from '../../utils/AISuggestion'
import { categorizeExpression, getLLMModel } from '../../utils/ai'
import { connectDB } from '../../utils/db'
import { boundedUnknown, formatZodErrorToMessage } from '../../utils/validation'

const RequestSchema = z.object({
  expression: z.string().trim().min(1, '請輸入表達').max(200, '表達過長'),
  context: z.string().trim().max(500).optional(),
  referenceExpressions: z.array(z.object({
    text: z.string().max(200),
    definition: z.string().max(300).optional(),
    usage_notes: z.string().max(300).optional(),
    region: z.string().max(50)
  })).max(10, '參考詞條最多10條').optional(),
  entryId: z.string().max(64).optional(),
  clientEntryKey: z.string().max(128).optional(),
  field: z.string().max(100).optional(),
  originalContent: boundedUnknown().optional()
})

export default defineEventHandler(async (event) => {
  try {
    if (!event.context.auth) {
      throw createError({
        statusCode: 401,
        message: '請先登錄'
      })
    }

    const body = (await readBody(event).catch(() => ({}))) ?? {}
    const validated = RequestSchema.safeParse(body)

    if (!validated.success) {
      const message = formatZodErrorToMessage(validated.error)
      throw createError({
        statusCode: 400,
        message
      })
    }

    const result = await categorizeExpression(
      validated.data.expression,
      validated.data.context,
      validated.data.referenceExpressions
    )

    await connectDB()

    const modelName = getLLMModel()
    const suggestions = await Promise.all(result.suggestions.map(async (s, index) => {
      const suggestion = await AISuggestion.create({
        entryId: validated.data.entryId,
        clientEntryKey: validated.data.clientEntryKey,
        suggestedTo: event.context.auth!.id,
        suggestionType: 'theme_classification',
        field: validated.data.field || 'theme',
        originalContent: validated.data.originalContent,
        suggestedContent: s,
        confidenceScore: s.confidence ?? 0.5,
        modelName,
        userAction: 'pending',
        metadata: {
          expression: validated.data.expression,
          context: validated.data.context,
          themeId: s.themeId,
          rank: index + 1
        }
      })
      return {
        themeId: s.themeId,
        explanation: s.explanation,
        confidence: s.confidence,
        suggestionId: suggestion._id.toString()
      }
    }))

    return {
      success: true,
      data: {
        suggestions
      }
    }
  } catch (error: any) {
    console.error('Categorize error:', error)
    if (error?.statusCode) throw error
    throw createError({
      statusCode: 500,
      message: '分類失敗'
    })
  }
})
