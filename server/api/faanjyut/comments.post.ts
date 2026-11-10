import { randomUUID } from 'node:crypto'
import mongoose from 'mongoose'
import { z } from 'zod'
import { FaanJyutComment } from '../../utils/FaanJyutComment'
import { User } from '../../utils/User'
import { cellStateId } from '../../utils/faanjyut/stable-id'
const Body = z.object({
  lexemeId: z.string().min(1),
  columnId: z.string().min(1).optional(),
  body: z.string().trim().min(1).max(5000),
  parentId: z.string().optional(),
})
export default defineEventHandler(async (event) => {
  const user = event.context.auth
  if (!user) throw createError({ statusCode: 401, message: '請先登錄' })
  const body = Body.parse(await readBody(event))
  await connectDB()
  const profile = await User.findById(user.id)
    .select('displayName username')
    .lean()
  const targetId = body.columnId
    ? cellStateId(body.lexemeId, body.columnId)
    : body.lexemeId
  const db = mongoose.connection.db!
  const session = await mongoose.connection.startSession()
  let comment: any
  try {
    await session.withTransaction(async () => {
      const parent = body.parentId
        ? await FaanJyutComment.findOne({
            id: body.parentId,
            targetId,
            deletedAt: { $exists: false },
          })
            .session(session)
            .lean()
        : null
      if (body.parentId && !parent)
        throw createError({ statusCode: 400, message: '回覆的批註不存在' })
      const now = new Date()
      ;[comment] = await FaanJyutComment.create(
        [
          {
            id: randomUUID(),
            targetType: body.columnId ? 'cell' : 'lexeme',
            targetId,
            source: 'user_comment',
            authorId: user.id,
            authorDisplay: profile?.displayName || profile?.username,
            content: body.body,
            replyTo: body.parentId,
            isResolved: false,
          },
        ],
        { session },
      )
      if (parent?.authorId && parent.authorId !== user.id)
        await db
          .collection('notifications')
          .insertOne(
            {
              id: randomUUID(),
              userId: parent.authorId,
              type: 'system',
              title: '泛粵批註有新回覆',
              message: `${profile?.displayName || profile?.username || '協作者'}：${body.body.slice(0, 200)}`,
              actionUrl: `/faanjyut/lexemes/${body.lexemeId}?tab=comments${body.columnId ? `&column=${encodeURIComponent(body.columnId)}` : ''}`,
              isRead: false,
              createdAt: now,
            },
            { session },
          )
      await db
        .collection('faanjyut_events')
        .insertOne(
          {
            type: 'comment.changed',
            payload: { lexemeId: body.lexemeId, columnId: body.columnId },
            createdAt: now,
            expiresAt: new Date(now.getTime() + 86400000),
          },
          { session },
        )
    })
  } finally {
    await session.endSession()
  }
  return { success: true, data: { comment } }
})
