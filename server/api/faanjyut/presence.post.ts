import mongoose from 'mongoose'
import { z } from 'zod'
import { User } from '../../utils/User'
const Body = z.object({
  sessionId: z.string().min(1).max(128),
  selected: z
    .object({ lexemeId: z.string(), columnId: z.string() })
    .nullable()
    .optional(),
  action: z.enum(['update', 'leave']).optional(),
  editing: z
    .object({ lexemeId: z.string(), columnId: z.string() })
    .nullable()
    .optional(),
})
export default defineEventHandler(async (event) => {
  const user = event.context.auth
  if (!user) throw createError({ statusCode: 401, message: '請先登錄' })
  const body = Body.parse(await readBody(event))
  await connectDB()
  const db = mongoose.connection.db!
  const presence = db.collection<any>('faanjyut_presence')
  const profile =
    body.action === 'leave'
      ? null
      : await User.findById(user.id).select('username displayName').lean()
  const session = await mongoose.connection.startSession()
  let users: any[] = []
  try {
    await session.withTransaction(async () => {
      const now = new Date()
      await db
        .collection('faanjyut_coordination')
        .updateOne(
          { _id: 'presence' } as any,
          { $inc: { revision: 1 } },
          { upsert: true, session },
        )
      if (body.action === 'leave')
        await presence.deleteOne(
          { userId: user.id, sessionId: body.sessionId },
          { session },
        )
      else
        await presence.updateOne(
          { userId: user.id, sessionId: body.sessionId },
          {
            $set: {
              name: profile?.displayName || profile?.username || '',
              selected: body.selected ?? null,
              editing: body.editing ?? null,
              expiresAt: new Date(now.getTime() + 60000),
            },
          },
          { upsert: true, session },
        )
      users = await presence
        .find({ expiresAt: { $gt: now } }, { projection: { _id: 0 }, session })
        .toArray()
      await db
        .collection('faanjyut_events')
        .insertOne(
          {
            type: 'presence',
            payload: { users },
            createdAt: now,
            expiresAt: new Date(now.getTime() + 86400000),
          },
          { session },
        )
    })
  } finally {
    await session.endSession()
  }
  return { success: true, data: { users } }
})
