import mongoose from 'mongoose'
import { z } from 'zod'
import { parseFaanjyutInput } from '../../utils/faanjyut/http'

const Query = z.object({ lexemeId: z.string().min(1) })

export default defineEventHandler(async (event) => {
  if (!event.context.auth)
    throw createError({ statusCode: 401, message: '請先登錄' })
  const { lexemeId } = parseFaanjyutInput(Query, getQuery(event))
  await connectDB()
  const history = await mongoose.connection
    .db!.collection('faanjyut_row_history')
    .find(
      { $or: [{ sourceId: lexemeId }, { targetId: lexemeId }] },
      { projection: { beforeCells: 0, afterVersions: 0 } },
    )
    .sort({ createdAt: -1 })
    .limit(100)
    .toArray()
  return { success: true, data: { history } }
})
