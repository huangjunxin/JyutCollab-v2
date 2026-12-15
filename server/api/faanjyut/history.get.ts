import mongoose from 'mongoose'
import { z } from 'zod'
import { actorNames } from '../../utils/faanjyut/actors'
import { parseFaanjyutInput } from '../../utils/faanjyut/http'

const Query = z.object({
  lexemeId: z.string().min(1),
  columnId: z.string().min(1),
  skip: z.coerce.number().int().min(0).default(0),
})

export default defineEventHandler(async (event) => {
  if (!event.context.auth)
    throw createError({ statusCode: 401, message: '請先登錄' })
  const { skip, ...query } = parseFaanjyutInput(Query, getQuery(event))
  await connectDB()
  const docs = await mongoose.connection
    .db!.collection<any>('faanjyut_cell_history')
    .find(query)
    .sort({ createdAt: -1, _id: -1 })
    .skip(skip)
    .limit(100)
    .toArray()
  const names = await actorNames(docs)
  return {
    success: true,
    data: {
      history: docs.map(({ _id, ...doc }) => ({
        id: String(_id),
        ...doc,
        userDisplay: names.get(doc.userId) ?? doc.userId,
      })),
    },
  }
})
