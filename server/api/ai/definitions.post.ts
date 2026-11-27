import { z } from 'zod'
import { DIALECT_IDS, getDialectLabel } from '../../../shared/dialects'
import { AISuggestion } from '../../utils/AISuggestion'
import { generateDefinitions, getLLMModel } from '../../utils/ai'
import { connectDB } from '../../utils/db'
import { boundedUnknown, formatZodErrorToMessage } from '../../utils/validation'

const RequestSchema = z.object({
  expression: z.string().trim().min(1, '請輸入表達').max(200, '表達過長'),
  region: z.enum(DIALECT_IDS as unknown as [string, ...string[]]).default('hongkong'),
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

    const result = await generateDefinitions(
      validated.data.expression,
      getDialectLabel(validated.data.region),
      validated.data.context,
      validated.data.referenceExpressions
    )

    await connectDB()

    const suggestion = await AISuggestion.create({
      entryId: validated.data.entryId,
      clientEntryKey: validated.data.clientEntryKey,
      suggestedTo: event.context.auth.id,
      suggestionType: 'definition',
      field: validated.data.field || 'senses.0.definition',
      originalContent: validated.data.originalContent,
      suggestedContent: result,
      confidenceScore: 0.5,
      modelName: getLLMModel(),
      userAction: 'pending',
      metadata: {
        expression: validated.data.expression,
        region: validated.data.region,
        context: validated.data.context
      }
    })

    return {
      success: true,
      data: {
        ...result,
        suggestionId: suggestion._id.toString()
      }
    }
  } catch (error: any) {
    console.error('[AI Definitions] Error:', error)
    if (error?.statusCode) throw error
    throw createError({
      statusCode: 500,
      message: '生成釋義失敗'
    })
  }
})
