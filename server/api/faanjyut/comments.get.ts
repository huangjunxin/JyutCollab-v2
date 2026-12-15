import { z } from 'zod'
import { FAANJYUT_SOURCE_BOOK } from '../../../shared/faanjyut'
import { FaanJyutColumn } from '../../utils/FaanJyutColumn'
import { FaanJyutComment } from '../../utils/FaanJyutComment'
import { cellStateId } from '../../utils/faanjyut/stable-id'
import { parseFaanjyutInput } from '../../utils/faanjyut/http'

const Query = z.object({
  lexemeId: z.string().min(1),
  columnId: z.string().min(1).optional(),
  wholeRow: z.literal('true').optional(),
  countsOnly: z.literal('true').optional(),
  unresolved: z.literal('true').optional(),
  focus: z.string().optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
  skip: z.coerce.number().int().min(0).default(0),
})

export default defineEventHandler(async (event) => {
  if (!event.context.auth) throw createError({ statusCode: 401, message: '請先登錄' })
  const query = parseFaanjyutInput(Query, getQuery(event))
  const { lexemeId, columnId } = query
  await connectDB()
  const columns = query.wholeRow
    ? await FaanJyutColumn.find({ sourceBook: FAANJYUT_SOURCE_BOOK, status: 'active' }).distinct('id')
    : columnId ? [columnId] : []
  const byTarget = new Map(columns.map((id) => [cellStateId(lexemeId, id), id]))
  const row = { targetType: 'lexeme', targetId: lexemeId }
  const cells = { targetType: 'cell', targetId: { $in: [...byTarget.keys()] } }
  const target = {
    ...(query.wholeRow ? { $or: [row, cells] } : columnId ? cells : row),
    deletedAt: { $exists: false },
  }
  const unresolved = { ...target, isResolved: { $ne: true } }
  const filter = query.unresolved ? unresolved : target
  const [total, unresolvedCount, comments, focused] = await Promise.all([
    FaanJyutComment.countDocuments(target),
    FaanJyutComment.countDocuments(unresolved),
    query.countsOnly ? [] : FaanJyutComment.find(filter)
      .sort({ createdAt: -1, _id: -1 }).skip(query.skip).limit(query.limit).lean(),
    query.focus ? FaanJyutComment.findOne({ ...target, id: query.focus }).lean() : null,
  ])
  if (query.countsOnly) return { success: true, data: { total, unresolvedCount } }
  const visible = focused ? [...comments, focused] : comments
  const missing = new Set(visible.flatMap((item) => item.replyTo ? [item.replyTo] : []))
  for (const item of visible) missing.delete(item.id)
  const parents = missing.size
    ? await FaanJyutComment.find({ ...target, id: { $in: [...missing] } }).lean()
    : []
  const withColumn = (item: typeof comments[number]) => ({
    ...item, columnId: item.columnId ?? byTarget.get(item.targetId),
  })
  return { success: true, data: {
    total, unresolvedCount,
    comments: comments.map(withColumn),
    focused: focused ? withColumn(focused) : null,
    parents: parents.map(withColumn),
  } }
})
