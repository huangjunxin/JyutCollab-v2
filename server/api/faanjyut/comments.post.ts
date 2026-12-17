import { randomUUID } from 'node:crypto'
import mongoose from 'mongoose'
import { z } from 'zod'
import { FaanJyutComment } from '../../utils/FaanJyutComment'
import { FaanJyutColumn } from '../../utils/FaanJyutColumn'
import { Lexeme } from '../../utils/Lexeme'
import { User } from '../../utils/User'
import { FAANJYUT_SOURCE_BOOK } from '../../../shared/faanjyut'
import { checkWriteFlag } from '../../utils/faanjyut/cells'
import { cellStateId } from '../../utils/faanjyut/stable-id'
import { parseFaanjyutInput } from '../../utils/faanjyut/http'

const Body = z.object({
  lexemeId: z.string().min(1),
  columnId: z.string().min(1).optional(),
  sessionId: z.string().optional(),
  body: z.string().trim().min(1).max(5000),
  parentId: z.string().optional(),
})

import { may } from '../../../shared/faanjyut-access'

export default defineEventHandler(async (event) => {
  const user = event.context.auth
  if (user && !may(user, 'comment')) throw createError({ statusCode: 403, message: '無權發表批註' })
  if (!user) throw createError({ statusCode: 401, message: '請先登錄' })
  const flagError = checkWriteFlag(useRuntimeConfig(event))
  if (flagError) throw createError({ statusCode: 503, message: flagError })

  const body = parseFaanjyutInput(Body, await readBody(event))
  await connectDB()

  const [lexemeExists, columnExists, profile] = await Promise.all([
    Lexeme.exists({
      id: body.lexemeId,
      'meta.sourceBook': FAANJYUT_SOURCE_BOOK,
      'status.publicationStatus': { $ne: 'archived' },
    }),
    body.columnId
      ? FaanJyutColumn.exists({
          id: body.columnId,
          sourceBook: FAANJYUT_SOURCE_BOOK,
          status: 'active',
        })
      : Promise.resolve(true),
    User.findById(user.id).select('displayName username').lean(),
  ])
  if (!lexemeExists)
    throw createError({ statusCode: 404, message: '詞條不存在' })
  if (!columnExists)
    throw createError({ statusCode: 404, message: '目標列不存在' })

  const targetId = body.columnId
    ? cellStateId(body.lexemeId, body.columnId)
    : body.lexemeId
  const db = mongoose.connection.db!
  const session = await mongoose.connection.startSession()
  let comment: any
  try {
    await session.withTransaction(async () => {
      await db.collection<any>('faanjyut_row_gates').updateOne(
        { _id: body.lexemeId }, { $inc: { revision: 1 } }, { session, upsert: true },
      )
      if (!await Lexeme.exists({ id: body.lexemeId, 'status.publicationStatus': { $ne: 'archived' } }).session(session)) {
        throw createError({ statusCode: 409, message: '詞條已刪除' })
      }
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
            lexemeId: body.lexemeId,
            columnId: body.columnId,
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
        await db.collection('notifications').insertOne(
          {
            id: randomUUID(),
            userId: parent.authorId,
            type: 'system',
            title: '泛粵批註有新回覆',
            message: `${profile?.displayName || profile?.username || '協作者'}：${body.body.slice(0, 200)}`,
            actionUrl: '/faanjyut?' + new URLSearchParams({
              lexeme: body.lexemeId, comment: comment.id,
              ...(body.columnId ? { column: body.columnId } : {}),
            }),
            isRead: false,
            createdAt: now,
          },
          { session },
        )
      await db.collection('faanjyut_events').insertOne(
        {
          type: 'comment.changed',
          payload: { lexemeId: body.lexemeId, columnId: body.columnId, sessionId: body.sessionId, commentId: comment.id },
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
