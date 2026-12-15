import { randomUUID } from 'node:crypto'
import mongoose from 'mongoose'
import { z } from 'zod'
import { FaanJyutColumn } from '../../utils/FaanJyutColumn'
import { Lexeme } from '../../utils/Lexeme'
import { User } from '../../utils/User'
import { FAANJYUT_SOURCE_BOOK } from '../../../shared/faanjyut'
import { workspaceCanEdit } from '../../utils/faanjyut/workspace'
import { parseFaanjyutInput } from '../../utils/faanjyut/http'
import { resolveCellCurrentValue } from '../../utils/faanjyut/cell-service'

const Body = z.object({
  action: z.enum(['acquire', 'renew', 'release']),
  lexemeId: z.string().min(1),
  columnId: z.string().min(1),
  sessionId: z.string().min(1).max(128),
  token: z.string().optional(),
})

export default defineEventHandler(async (event) => {
  const user = event.context.auth
  if (!user) throw createError({ statusCode: 401, message: '請先登錄' })
  if (useRuntimeConfig(event).faanjyutWriteEnabled !== true)
    throw createError({ statusCode: 503, message: '泛粵字表寫入功能未開啟' })
  const body = parseFaanjyutInput(Body, await readBody(event))
  await connectDB()
  const [column, row, profile] = await Promise.all([
    FaanJyutColumn.findOne({
      id: body.columnId,
      sourceBook: FAANJYUT_SOURCE_BOOK,
    }).lean(),
    Lexeme.findOne({
      id: body.lexemeId,
      'meta.sourceBook': FAANJYUT_SOURCE_BOOK,
      'status.publicationStatus': { $ne: 'archived' },
    }).lean(),
    User.findById(user.id).select('displayName username').lean(),
  ])
  if (!column || !row || !workspaceCanEdit(column, user))
    throw createError({ statusCode: 403, message: '此格不可編輯' })
  const db = mongoose.connection.db!
  const leases = db.collection<any>('faanjyut_leases')
  const name = profile?.displayName || profile?.username || ''
  const session = await mongoose.connection.startSession()
  let expiresAt = new Date()
  let token = body.token ?? ''
  let changed = true
  try {
    await session.withTransaction(async () => {
      const now = new Date()
      expiresAt = new Date(now.getTime() + 30000)
      await db
        .collection('faanjyut_row_gates')
        .updateOne(
          { _id: body.lexemeId } as any,
          { $inc: { revision: 1 } },
          { upsert: true, session },
        )
      const currentRow = await Lexeme.exists({
        id: body.lexemeId,
        'meta.sourceBook': FAANJYUT_SOURCE_BOOK,
        'status.publicationStatus': { $ne: 'archived' },
      }).session(session)
      if (!currentRow)
        throw createError({ statusCode: 409, message: '詞條已移除' })
      if (body.action === 'acquire') {
        token = randomUUID()
        const result = await leases.findOneAndUpdate(
          {
            lexemeId: body.lexemeId,
            columnId: body.columnId,
            $or: [
              { expiresAt: { $lte: now } },
              { userId: user.id, sessionId: body.sessionId },
            ],
          },
          {
            $set: {
              userId: user.id,
              sessionId: body.sessionId,
              name,
              token,
              expiresAt,
            },
          },
          { upsert: true, returnDocument: 'after', session },
        )
        if (!result)
          throw createError({ statusCode: 409, message: '此格正在編輯中' })
      } else {
        const filter = {
          lexemeId: body.lexemeId,
          columnId: body.columnId,
          userId: user.id,
          sessionId: body.sessionId,
          token: body.token,
          expiresAt: { $gt: now },
        }
        if (body.action === 'renew') {
          const result = await leases.updateOne(
            filter,
            { $set: { expiresAt } },
            { session },
          )
          if (!result.matchedCount)
            throw createError({ statusCode: 409, message: '編輯權已過期' })
        } else {
          const released = await leases.deleteOne(
            {
              lexemeId: body.lexemeId,
              columnId: body.columnId,
              userId: user.id,
              sessionId: body.sessionId,
              ...(body.token ? { token: body.token } : {}),
            },
            { session },
          )
          changed = released.deletedCount > 0
        }
      }
      if (changed)
        await db.collection('faanjyut_events').insertOne(
          {
            type: 'lease.changed',
            payload: {
              action: body.action,
              lexemeId: body.lexemeId,
              columnId: body.columnId,
              userId: user.id,
              sessionId: body.sessionId,
              name,
              expiresAt,
            },
            createdAt: now,
            expiresAt: new Date(now.getTime() + 86400000),
          },
          { session },
        )
    })
  } catch (error: any) {
    if (error.code === 11000) {
      const owner = await leases.findOne(
        {
          lexemeId: body.lexemeId,
          columnId: body.columnId,
          expiresAt: { $gt: new Date() },
        },
        { projection: { _id: 0, token: 0 } },
      )
      throw createError({
        statusCode: 409,
        message: '此格正在編輯中',
        data: { owner },
      })
    }
    throw error
  } finally {
    await session.endSession()
  }

  if (body.action === 'release') return null
  if (body.action === 'renew') {
    return { success: true, data: { expiresAt: expiresAt.toISOString() } }
  }

  const current = await resolveCellCurrentValue({
    lexemeId: body.lexemeId,
    column,
  })
  return {
    success: true,
    data: {
      token,
      expiresAt: expiresAt.toISOString(),
      value: current.value,
      state: current.state,
      version: current.version,
    },
  }
})
