/**
 * POST /api/faanjyut/lexemes（FaanjyutV1Design §8、§12、§13 P5）
 * 新建詞條：JC- sourceKey（faanjyut_counters 計數器，事務內原子遞增）、publication=draft，
 * Lexeme + 每格 Entry + CellState + EditHistory 單一事務；未登錄 401；結構非法 400；
 * runtime flag 關閉 503（§9）；列不存在/無權 400/403；撞唯一索引 409（httpErrorForCreateLexeme）。
 */
import mongoose from 'mongoose'
import { may } from '../../../../shared/faanjyut-access'
import { checkWriteFlag } from '../../../utils/faanjyut/cells'
import {
  CreateLexemeBodySchema,
  LEXEME_CREATE_FAILED_MESSAGE,
  createLexeme,
  httpErrorForCreateLexeme
} from '../../../utils/faanjyut/lexeme-create'
import { adaptMongooseLexemeCreateDb } from '../../../utils/faanjyut/mongo-db'
import { requireSenseReview } from '../../../utils/faanjyut/sense-check'
import { getFaanjyutSenseWarnings } from '../../../../shared/faanjyut-senses'

export default defineEventHandler(async (event) => {
  const user = event.context.auth
  if (!user) {
    throw createError({ statusCode: 401, message: '請先登錄' })
  }

  if (!may(user, 'create')) throw createError({ statusCode: 403, message: '無權新增詞條' })
  const config = useRuntimeConfig(event)
  const flagError = checkWriteFlag(config)
  if (flagError) {
    throw createError({ statusCode: 503, message: flagError })
  }

  const body = await readBody(event)
  const validated = CreateLexemeBodySchema.safeParse(body)
  if (!validated.success) {
    throw createError({
      statusCode: 400,
      message: formatZodErrorToMessage(validated.error)
    })
  }

  const input = validated.data
  const warnings = getFaanjyutSenseWarnings(input.definitionRaw, [
    ...input.initialCells.map(({ dialectId, raw }) => ({ label: dialectId, raw })),
    { label: '語法', raw: input.pos ?? '' },
    { label: '代表字', raw: input.representativeChar ?? '' },
    { label: '綜合音', raw: input.compositePronunciation ?? '' },
  ])
  requireSenseReview(warnings, input.ackWarnings)
  await connectDB()

  const db = adaptMongooseLexemeCreateDb(mongoose.connection)
  if ((input.theme && !may(user, 'theme')) || (input.compositePronunciation && !may(user, 'composite')) ||
        (input.representativeChar && !may(user, 'characters')) || (input.pos && !may(user, 'definition'))) {
    throw createError({ statusCode: 403, message: '無權填寫所選資料列' })
  }
  try {
    const data = await createLexeme(db, input, user)
    return { success: true, data }
  } catch (error: any) {
    const mapped = httpErrorForCreateLexeme(error)
    if (mapped) {
      throw createError({ statusCode: mapped.statusCode, message: mapped.message })
    }
    console.error('Create faanjyut lexeme error:', error?.message ?? error)
    throw createError({ statusCode: 500, message: LEXEME_CREATE_FAILED_MESSAGE })
  }
})
