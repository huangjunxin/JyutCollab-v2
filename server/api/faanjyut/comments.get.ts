import { z } from 'zod'
import { FaanJyutComment } from '../../utils/FaanJyutComment'
import { cellStateId } from '../../utils/faanjyut/stable-id'
import { parseFaanjyutInput } from '../../utils/faanjyut/http'

const Query = z.object({
  lexemeId: z.string().min(1),
  columnId: z.string().min(1).optional(),
  countsOnly: z.literal('true').optional(),
  unresolved: z.literal('true').optional(),
  focus: z.string().optional(),
  limit: z.coerce.number().int().min(1).max(200).default(200),
  skip: z.coerce.number().int().min(0).max(10000).default(0),
})

export default defineEventHandler(async (event) => {
  if (!event.context.auth)
    throw createError({ statusCode: 401, message: '請先登錄' })
  const query = parseFaanjyutInput(Query, getQuery(event))
  await connectDB()
  const target = {
    targetType: query.columnId ? 'cell' : 'lexeme',
    targetId: query.columnId
      ? cellStateId(query.lexemeId, query.columnId)
      : query.lexemeId,
    deletedAt: { $exists: false },
  }
  const unresolved = { ...target, isResolved: { $ne: true } }
  const filter = query.unresolved ? unresolved : target
  const [total, unresolvedCount, comments, focused] = await Promise.all([
    FaanJyutComment.countDocuments(target),
    FaanJyutComment.countDocuments(unresolved),
    query.countsOnly ? [] : FaanJyutComment.find(filter)
      .sort({ createdAt: -1, _id: -1 }).skip(query.skip).limit(query.limit).lean(),
    query.focus ? FaanJyutComment.findOne({ ...filter, id: query.focus }).lean() : null,
  ])
  return { success: true, data: { comments, focused, total, unresolvedCount } }
})
