import mongoose from 'mongoose'
import { z } from 'zod'
import { User } from '../../utils/User'
import { parseFaanjyutInput } from '../../utils/faanjyut/http'

const MAX_SESSIONS_PER_USER = 5
const PRESENCE_TTL_MS = 60000
const EVENT_TTL_MS = 86400000

const Body = z.object({
  sessionId: z.string().min(1).max(128),
  selected: z
    .object({ lexemeId: z.string().min(1), columnId: z.string().min(1) })
    .nullable()
    .optional(),
  action: z.enum(['update', 'leave']).optional(),
  editing: z
    .object({ lexemeId: z.string().min(1), columnId: z.string().min(1) })
    .nullable()
    .optional(),
})

export default defineEventHandler(async (event) => {
  const user = event.context.auth
  if (!user) throw createError({ statusCode: 401, message: '請先登錄' })
  const body = parseFaanjyutInput(Body, await readBody(event))
  await connectDB()

  const db = mongoose.connection.db!
  const presence = db.collection<any>('faanjyut_presence')
  const now = new Date()

  if (body.action === 'leave') {
    await presence.deleteOne({ userId: user.id, sessionId: body.sessionId })
    await db.collection('faanjyut_events').insertOne({
      type: 'presence.changed',
      payload: { action: 'leave', userId: user.id, sessionId: body.sessionId },
      createdAt: now,
      expiresAt: new Date(now.getTime() + EVENT_TTL_MS),
    })
  } else {
    const [profile, activeLease] = await Promise.all([
      User.findById(user.id).select('username displayName').lean(),
      db
        .collection<any>('faanjyut_leases')
        .findOne(
          { userId: user.id, sessionId: body.sessionId, expiresAt: { $gt: now } },
          { projection: { lexemeId: 1, columnId: 1 } },
        ),
    ])
    const name = profile?.displayName || profile?.username || ''
    // 以 faanjyut_leases 作為編輯中狀態的權威來源
    const editing = activeLease
      ? { lexemeId: activeLease.lexemeId, columnId: activeLease.columnId }
      : null
    const expiresAt = new Date(now.getTime() + PRESENCE_TTL_MS)

    await presence.updateOne(
      { userId: user.id, sessionId: body.sessionId },
      {
        $set: {
          name,
          selected: body.selected ?? null,
          editing,
          expiresAt,
        },
      },
      { upsert: true },
    )

    // 限制單用戶最多保留 MAX_SESSIONS_PER_USER 個活躍會話
    const excess = await presence
      .find(
        { userId: user.id, expiresAt: { $gt: now } },
        { projection: { _id: 1 } },
      )
      .sort({ expiresAt: -1 })
      .skip(MAX_SESSIONS_PER_USER)
      .toArray()
    if (excess.length > 0) {
      await presence.deleteMany({ _id: { $in: excess.map((doc) => doc._id) } })
    }

    await db.collection('faanjyut_events').insertOne({
      type: 'presence.changed',
      payload: {
        action: 'update',
        user: {
          userId: user.id,
          sessionId: body.sessionId,
          name,
          selected: body.selected ?? null,
          editing,
          expiresAt,
        },
      },
      createdAt: now,
      expiresAt: new Date(now.getTime() + EVENT_TTL_MS),
    })
  }

  const users = await presence
    .find({ expiresAt: { $gt: now } }, { projection: { _id: 0 } })
    .limit(500)
    .toArray()

  return { success: true, data: { users } }
})
