import mongoose from 'mongoose'
import { z } from 'zod'
import { parseFaanjyutInput } from '../../utils/faanjyut/http'

const Query = z.object({
  lexemeId: z.string().min(1),
  columnId: z.string().min(1),
})

export default defineEventHandler(async (event) => {
  if (!event.context.auth)
    throw createError({ statusCode: 401, message: '請先登錄' })
  const query = parseFaanjyutInput(Query, getQuery(event))
  await connectDB()
  const docs = await mongoose.connection
    .db!.collection<any>('faanjyut_cell_history')
    .find(query)
    .sort({ createdAt: -1 })
    .limit(100)
    .toArray()
  return {
    success: true,
    data: {
      history: docs.map(({ _id, ...doc }) => ({ id: String(_id), ...doc })),
    },
  }
})
