import { z } from 'zod'
import { FaanJyutComment } from '../../utils/FaanJyutComment'
import { cellStateId } from '../../utils/faanjyut/stable-id'
import { parseFaanjyutInput } from '../../utils/faanjyut/http'

const Query = z.object({
  lexemeId: z.string().min(1),
  columnId: z.string().min(1).optional(),
  limit: z.coerce.number().int().min(1).max(200).default(200),
  skip: z.coerce.number().int().min(0).max(10000).default(0),
})

export default defineEventHandler(async (event) => {
  if (!event.context.auth)
    throw createError({ statusCode: 401, message: '請先登錄' })
  const query = parseFaanjyutInput(Query, getQuery(event))
  await connectDB()
  const comments = await FaanJyutComment.find({
    targetType: query.columnId ? 'cell' : 'lexeme',
    targetId: query.columnId
      ? cellStateId(query.lexemeId, query.columnId)
      : query.lexemeId,
    deletedAt: { $exists: false },
  })
    .sort({ createdAt: 1 })
    .skip(query.skip)
    .limit(query.limit)
    .lean()
  return { success: true, data: { comments } }
})
