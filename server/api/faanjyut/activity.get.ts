import mongoose from 'mongoose'
import { User } from '../../utils/User'
export default defineEventHandler(async (event) => {
  if (!event.context.auth)
    throw createError({ statusCode: 401, message: '請先登錄' })
  await connectDB()
  const activity = await mongoose.connection
    .db!.collection<any>('faanjyut_cell_history')
    .aggregate([
      { $sort: { createdAt: -1 } },
      { $group: { _id: '$userId', latest: { $first: '$$ROOT' } } },
      { $replaceRoot: { newRoot: '$latest' } },
      { $sort: { createdAt: -1 } },
      { $limit: 100 },
    ])
    .toArray()
  const ids = activity
    .map((item) => item.userId)
    .filter((id) => mongoose.isValidObjectId(id))
  const users = await User.find({ _id: { $in: ids } })
    .select('displayName username')
    .lean()
  const names = new Map(
    users.map((user) => [String(user._id), user.displayName || user.username]),
  )
  return {
    success: true,
    data: {
      activity: activity.map((item) => ({
        ...item,
        userDisplay: names.get(item.userId) ?? item.userId,
      })),
    },
  }
})
