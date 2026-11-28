import mongoose from 'mongoose'
import { z } from 'zod'
import { User } from '../../utils/User'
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
  const ids = [
    ...new Set(
      docs
        .map((item) => item.userId)
        .filter((id) => mongoose.isValidObjectId(id)),
    ),
  ]
  const users = ids.length
    ? await User.find({ _id: { $in: ids } })
        .select('displayName username')
        .lean()
    : []
  const names = new Map(
    users.map((user) => [String(user._id), user.displayName || user.username]),
  )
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
