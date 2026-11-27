import { randomUUID } from 'node:crypto'
import mongoose from 'mongoose'
import { z } from 'zod'
import { FaanJyutColumn } from '../../utils/FaanJyutColumn'
import { Lexeme } from '../../utils/Lexeme'
import { User } from '../../utils/User'
import { FAANJYUT_SOURCE_BOOK } from '../../../shared/faanjyut'
import categories from '../../../shared/faanjyut-categories.json'
import { parseFaanjyutInput } from '../../utils/faanjyut/http'
import {
  resolveCellCurrentValue,
  writeWorkspaceCell,
} from '../../utils/faanjyut/cell-service'

const keys = ['DI', 'DJ', 'DK'] as const
const triple = z.object({ DI: z.string(), DJ: z.string(), DK: z.string() })
const versions = z.object({
  DI: z.number().int().min(0),
  DJ: z.number().int().min(0),
  DK: z.number().int().min(0),
})
const Body = z.object({
  action: z.enum(['acquire', 'renew', 'save', 'release']),
  lexemeId: z.string().min(1),
  sessionId: z.string().min(1),
  tokens: triple.optional(),
  baseVersions: versions.optional(),
  values: triple.optional(),
  mutationId: z.string().min(1).optional(),
})

export default defineEventHandler(async (event) => {
  const user = event.context.auth
  if (!user || user.role !== 'admin')
    throw createError({ statusCode: 403, message: '需要管理員權限' })
  if (useRuntimeConfig(event).faanjyutWriteEnabled !== true)
    throw createError({ statusCode: 503, message: '泛粵字表寫入功能未開啟' })
  const body = parseFaanjyutInput(Body, await readBody(event))
  if (body.action !== 'acquire' && body.action !== 'release' && !body.tokens)
    throw createError({ statusCode: 400, message: '缺少編輯權' })
  if (
    body.action === 'save' &&
    (!body.baseVersions || !body.values || !body.mutationId)
  )
    throw createError({ statusCode: 400, message: '缺少詞場資料' })
  if (body.values) {
    const top = categories.find((item) => item.value === body.values!.DI)
    const middle = top?.children.find((item) => item.value === body.values!.DJ)
    if (
      (body.values.DI && !top) ||
      (body.values.DJ && !middle) ||
      (body.values.DK && !middle?.children.includes(body.values.DK)) ||
      (!body.values.DI && (body.values.DJ || body.values.DK)) ||
      (!body.values.DJ && body.values.DK)
    )
      throw createError({ statusCode: 422, message: '詞場層級不一致' })
  }

  await connectDB()
  const db = mongoose.connection.db!
  const profile = await User.findById(user.id)
    .select('displayName username')
    .lean()
  const name = profile?.displayName || profile?.username || ''
  const columns = await FaanJyutColumn.find({
    sourceBook: FAANJYUT_SOURCE_BOOK,
    status: 'active',
    sourceColumnLetter: { $in: keys },
  }).lean()
  const byKey = Object.fromEntries(
    columns.map((column) => [column.sourceColumnLetter, column]),
  ) as Record<string, any>
  if (keys.some((key) => !byKey[key]))
    throw createError({ statusCode: 409, message: '詞場欄位不存在' })

  const matchPrior = (prior: any) => {
    if (
      prior.kind !== 'theme' ||
      prior.lexemeId !== body.lexemeId ||
      JSON.stringify(prior.values) !== JSON.stringify(body.values)
    )
      throw createError({ statusCode: 409, message: '修改識別碼已使用' })
    return prior.result
  }

  if (body.action === 'save') {
    const prior = await db
      .collection<any>('faanjyut_mutations')
      .findOne({ userId: user.id, mutationId: body.mutationId })
    if (prior) return { success: true, data: matchPrior(prior) }
  }

  const session = await mongoose.connection.startSession()
  let result: any = {}
  try {
    await session.withTransaction(async () => {
      const now = new Date()
      const expiresAt = new Date(now.getTime() + 30000)
      await db
        .collection('faanjyut_row_gates')
        .updateOne(
          { _id: body.lexemeId } as any,
          { $inc: { revision: 1 } },
          { upsert: true, session },
        )

      if (body.action === 'save') {
        const txPrior = await db
          .collection<any>('faanjyut_mutations')
          .findOne({ userId: user.id, mutationId: body.mutationId }, { session })
        if (txPrior) {
          result = matchPrior(txPrior)
          return
        }
      }

      if (body.action === 'release') {
        // 冪等釋放：租約已過期或已被釋放時不再拋 409
        const deleteFilter: Record<string, unknown> = {
          lexemeId: body.lexemeId,
          columnId: { $in: keys.map((key) => byKey[key].id) },
          userId: user.id,
          sessionId: body.sessionId,
        }
        if (body.tokens) {
          deleteFilter.token = { $in: Object.values(body.tokens) }
        }
        const released = await db
          .collection('faanjyut_leases')
          .deleteMany(deleteFilter, { session })
        if (released.deletedCount > 0) {
          for (const key of keys) {
            await db.collection('faanjyut_events').insertOne(
              {
                type: 'lease.changed',
                payload: {
                  action: 'release',
                  lexemeId: body.lexemeId,
                  columnId: byKey[key].id,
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
          }
        }
        return
      }

      const row = await Lexeme.findOne({
        id: body.lexemeId,
        'meta.sourceBook': FAANJYUT_SOURCE_BOOK,
        'status.publicationStatus': { $ne: 'archived' },
      })
        .session(session)
        .lean()
      if (!row) throw createError({ statusCode: 409, message: '詞條已移除' })

      const tokens: Record<string, string> = {}
      const currentValues: Record<string, string> = {}
      const currentVersions: Record<string, number> = {}

      for (const key of keys) {
        const column = byKey[key]
        const columnId = column.id
        if (body.action === 'acquire') {
          const token = randomUUID()
          await db.collection('faanjyut_leases').findOneAndUpdate(
            {
              lexemeId: body.lexemeId,
              columnId,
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
            { upsert: true, session },
          )
          tokens[key] = token
        } else {
          const lease = await db.collection('faanjyut_leases').findOneAndUpdate(
            {
              lexemeId: body.lexemeId,
              columnId,
              userId: user.id,
              sessionId: body.sessionId,
              token: body.tokens?.[key],
              expiresAt: { $gt: now },
            },
            {
              $set:
                body.action === 'renew'
                  ? { checkedAt: now, expiresAt }
                  : { checkedAt: now },
            },
            { session },
          )
          if (!lease)
            throw createError({ statusCode: 409, message: '詞場編輯權已過期' })
        }

        const current = await resolveCellCurrentValue({
          lexemeId: body.lexemeId,
          column,
          session,
        })
        currentValues[key] = current.value
        currentVersions[key] = current.version
        if (
          body.action === 'save' &&
          currentVersions[key] !== body.baseVersions![key]
        ) {
          throw createError({ statusCode: 409, message: '詞場已變更，請重新載入' })
        }
      }

      if (body.action === 'acquire') {
        result = {
          tokens,
          values: currentValues,
          baseVersions: currentVersions,
          expiresAt: expiresAt.toISOString(),
        }
      } else if (body.action === 'renew') {
        result = {
          tokens: body.tokens,
          values: currentValues,
          baseVersions: currentVersions,
          expiresAt: expiresAt.toISOString(),
        }
      } else {
        let anyChanged = false
        for (const key of keys) {
          const writeRes = await writeWorkspaceCell({
            session,
            db,
            lexeme: row as any,
            column: byKey[key],
            rawValue: body.values![key],
            user,
            baseVersion: currentVersions[key],
            now,
            updateLexemeMeta: false,
            emitEvent: true,
          })
          currentVersions[key] = writeRes.version
          if (writeRes.changed) anyChanged = true
        }
        if (anyChanged) {
          await Lexeme.updateOne(
            { id: body.lexemeId },
            {
              $set: {
                'meta.theme': {
                  level1: body.values!.DI,
                  level2: body.values!.DJ,
                  level3: body.values!.DK,
                },
                'meta.editedAfterImport': true,
              },
            },
            { session },
          )
        }
        result = { values: body.values, versions: currentVersions }
        await db.collection('faanjyut_mutations').insertOne(
          {
            userId: user.id,
            mutationId: body.mutationId,
            kind: 'theme',
            lexemeId: body.lexemeId,
            values: body.values,
            result,
            createdAt: now,
          },
          { session },
        )
        await db.collection('faanjyut_leases').deleteMany(
          {
            lexemeId: body.lexemeId,
            userId: user.id,
            sessionId: body.sessionId,
            token: { $in: Object.values(body.tokens!) },
          },
          { session },
        )
      }

      const leaseAction = body.action === 'save' ? 'release' : body.action
      for (const key of keys) {
        await db.collection('faanjyut_events').insertOne(
          {
            type: 'lease.changed',
            payload: {
              action: leaseAction,
              lexemeId: body.lexemeId,
              columnId: byKey[key].id,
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
      }
    })
  } catch (error: any) {
    if (error.code === 11000)
      throw createError({ statusCode: 409, message: '詞場正在編輯中或已變更' })
    throw error
  } finally {
    await session.endSession()
  }

  return { success: true, data: result }
})
