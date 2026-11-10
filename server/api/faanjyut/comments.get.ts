import { z } from 'zod'
import { FaanJyutComment } from '../../utils/FaanJyutComment'
import { cellStateId } from '../../utils/faanjyut/stable-id'
const Query = z.object({
  lexemeId: z.string().min(1),
  columnId: z.string().min(1).optional(),
})
export default defineEventHandler(async (event) => {
  if (!event.context.auth)
    throw createError({ statusCode: 401, message: '請先登錄' })
  const query = Query.parse(getQuery(event))
  await connectDB()
  const comments = await FaanJyutComment.find({
    targetType: query.columnId ? 'cell' : 'lexeme',
    targetId: query.columnId
      ? cellStateId(query.lexemeId, query.columnId)
      : query.lexemeId,
    deletedAt: { $exists: false },
  })
    .sort({ createdAt: 1 })
    .lean()
  return { success: true, data: { comments } }
})
