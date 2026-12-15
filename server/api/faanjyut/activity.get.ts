import mongoose from 'mongoose'
import { z } from 'zod'
import { actorNames } from '../../utils/faanjyut/actors'
import { parseFaanjyutInput } from '../../utils/faanjyut/http'

const Query = z.object({
  columnId: z.string().min(1).optional(),
  perPerson: z.literal('true').optional(),
  onlyOthers: z.union([z.literal('true'), z.literal('false')]).optional(),
  skip: z.coerce.number().int().min(0).max(5000).default(0),
  limit: z.coerce.number().int().min(1).max(200).default(60),
})

export default defineEventHandler(async (event) => {
  const auth = event.context.auth
  if (!auth) throw createError({ statusCode: 401, message: '請先登錄' })
  const query = parseFaanjyutInput(Query, getQuery(event))
  await connectDB()

  const match: Record<string, unknown> = {}
  if (query.columnId) match.columnId = query.columnId
  if (query.onlyOthers === 'true') match.userId = { $ne: auth.id }

  const pipeline: any[] = [
    ...(Object.keys(match).length ? [{ $match: match }] : []),
    { $sort: { createdAt: -1, _id: -1 } },
    ...(query.perPerson ? [
      { $group: { _id: '$userId', latest: { $first: '$$ROOT' } } },
      { $replaceRoot: { newRoot: '$latest' } },
      { $sort: { createdAt: -1, _id: -1 } },
    ] : []),
    { $skip: query.skip },
    { $limit: query.limit },
  ]
  const activity = await mongoose.connection
    .db!.collection<any>('faanjyut_cell_history')
    .aggregate(pipeline)
    .toArray()

  const names = await actorNames(activity)
  return {
    success: true,
    data: {
      activity: activity.map(({ _id, ...item }) => ({
        id: String(_id),
        ...item,
        userDisplay: names.get(item.userId) ?? item.userId,
      })),
      hasMore: activity.length === query.limit,
    },
  }
})
