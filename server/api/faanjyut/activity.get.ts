import mongoose from 'mongoose'
import { z } from 'zod'
import { Lexeme } from '../../utils/Lexeme'
import { actorNames } from '../../utils/faanjyut/actors'
import { parseFaanjyutInput } from '../../utils/faanjyut/http'

const Query = z.object({
  columnId: z.string().min(1).optional(),
  mode: z.enum(['all', 'person', 'operation']).default('all'),
  operationId: z.string().uuid().optional(),
  onlyOthers: z.literal('true').optional(),
  skip: z.coerce.number().int().min(0).default(0),
  limit: z.coerce.number().int().min(1).max(200).default(60),
})

export default defineEventHandler(async (event) => {
  const auth = event.context.auth
  if (!auth) throw createError({ statusCode: 401, message: '請先登錄' })
  const query = parseFaanjyutInput(Query, getQuery(event))
  await connectDB()
  const match: Record<string, unknown> = {}
  if (query.columnId) match.columnId = query.columnId
  if (query.onlyOthers) match.userId = { $ne: auth.id }
  if (query.operationId) match.operationId = query.operationId

  const sort = { $sort: { createdAt: -1, _id: -1 } }
  const grouped = query.mode !== 'all' && !query.operationId
  const docs = await mongoose.connection.db!.collection('faanjyut_cell_history').aggregate([
    { $match: match },
    sort,
    ...(grouped ? [
      { $group: {
        _id: query.mode === 'person' ? '$userId' : { $ifNull: ['$operationId', '$_id'] },
        latest: { $first: '$$ROOT' },
        count: { $sum: 1 },
      } },
      { $replaceWith: { $mergeObjects: ['$latest', { count: '$count' }] } },
      sort,
    ] : []),
    { $skip: query.skip },
    { $limit: query.limit + 1 },
  ]).toArray()
  const page = docs.slice(0, query.limit)
  const ids = [...new Set(page.map((item) => item.lexemeId))]
  const [names, rows] = await Promise.all([
    actorNames(page),
    Lexeme.find({ id: { $in: ids } }).select('id meta.sourceKey meta.representativeChar').lean(),
  ])
  const labels = new Map(rows.map((row) => [row.id, [
    row.meta?.representativeChar?.display ?? row.meta?.representativeChar?.raw,
    row.meta?.sourceKey,
  ].filter(Boolean).join(' · ')]))
  return {
    success: true,
    data: {
      activity: page.map(({ _id, ...item }) => ({
        ...item,
        id: String(_id),
        lexemeLabel: labels.get(item.lexemeId) || item.lexemeId,
        userDisplay: names.get(item.userId) ?? item.userId,
      })),
      hasMore: docs.length > query.limit,
    },
  }
})
