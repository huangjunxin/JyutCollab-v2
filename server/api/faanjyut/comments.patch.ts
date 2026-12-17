import mongoose from 'mongoose'
import { z } from 'zod'
import { FaanJyutComment } from '../../utils/FaanJyutComment'
import { FaanJyutCellState } from '../../utils/FaanJyutCellState'
import { checkWriteFlag } from '../../utils/faanjyut/cells'
import { parseFaanjyutInput } from '../../utils/faanjyut/http'

const Body = z.object({
  sessionId: z.string().optional(),
  id: z.string().min(1),
  action: z.enum(['resolve', 'reopen']),
  lexemeId: z.string().optional(),
  columnId: z.string().optional(),
})

import { may } from '../../../shared/faanjyut-access'

export default defineEventHandler(async (event) => {
  const user = event.context.auth
  if (!user) throw createError({ statusCode: 401, message: '請先登錄' })
  const flagError = checkWriteFlag(useRuntimeConfig(event))
  if (flagError) throw createError({ statusCode: 503, message: flagError })

  const body = parseFaanjyutInput(Body, await readBody(event))
  await connectDB()
  const session = await mongoose.connection.startSession()
  let comment: any
  try {
    await session.withTransaction(async () => {
      comment = await FaanJyutComment.findOne({
        id: body.id,
        deletedAt: { $exists: false },
      }).session(session)
      if (!comment)
        throw createError({ statusCode: 404, message: '批註不存在' })
      if (!may(user, comment.authorId === user.id ? 'comment' : 'moderate'))
        throw createError({
          statusCode: 403,
          message: '只有作者或管理員可更改狀態',
        })
      comment.isResolved = body.action === 'resolve'
      comment.resolvedBy = comment.isResolved ? user.id : undefined
      comment.resolvedAt = comment.isResolved ? new Date() : undefined
      await comment.save({ session })
      const cell =
        comment.targetType === 'cell' && !comment.lexemeId
          ? await FaanJyutCellState.findOne({ id: comment.targetId })
              .select('lexemeId columnId')
              .session(session)
              .lean()
          : null
      const now = new Date()
      await mongoose.connection.db!.collection('faanjyut_events').insertOne(
        {
          type: 'comment.changed',
          payload: {
            sessionId: body.sessionId, commentId: comment.id,
            lexemeId: comment.lexemeId ?? cell?.lexemeId ?? body.lexemeId ?? comment.targetId,
            columnId: comment.columnId ?? cell?.columnId ?? body.columnId,
          },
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
