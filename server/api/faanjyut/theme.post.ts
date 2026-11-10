import { randomUUID } from 'node:crypto'
import mongoose from 'mongoose'
import { z } from 'zod'
import { FaanJyutColumn } from '../../utils/FaanJyutColumn'
import { FaanJyutCellState } from '../../utils/FaanJyutCellState'
import { Lexeme } from '../../utils/Lexeme'
import { User } from '../../utils/User'
import { FAANJYUT_SOURCE_BOOK } from '../../../shared/faanjyut'
import categories from '../../../shared/faanjyut-categories.json'
import { cellStateId } from '../../utils/faanjyut/stable-id'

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
  const body = Body.parse(await readBody(event))
  if (body.action !== 'acquire' && !body.tokens)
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
  if (body.action === 'save') {
    const prior = await db
      .collection<any>('faanjyut_mutations')
      .findOne({ userId: user.id, mutationId: body.mutationId })
    if (prior) {
      if (
        prior.kind !== 'theme' ||
        prior.lexemeId !== body.lexemeId ||
        JSON.stringify(prior.values) !== JSON.stringify(body.values)
      )
        throw createError({ statusCode: 409, message: '修改識別碼已使用' })
      return { success: true, data: prior.result }
    }
  }
  const session = await mongoose.connection.startSession()
  let result: any = {}
  try {
    await session.withTransaction(async () => {
      const now = new Date(),
        expiresAt = new Date(now.getTime() + 30000)
      await db
        .collection('faanjyut_row_gates')
        .updateOne(
          { _id: body.lexemeId } as any,
          { $inc: { revision: 1 } },
          { upsert: true, session },
        )
      const row = await Lexeme.findOne({
        id: body.lexemeId,
        'meta.sourceBook': FAANJYUT_SOURCE_BOOK,
        'status.publicationStatus': { $ne: 'archived' },
      }).session(session)
      if (!row) throw createError({ statusCode: 409, message: '詞條已移除' })
      const tokens: Record<string, string> = {},
        currentValues: Record<string, string> = {},
        currentVersions: Record<string, number> = {}
      for (const key of keys) {
        const columnId = byKey[key].id
        const filter: any = {
          lexemeId: body.lexemeId,
          columnId,
          userId: user.id,
          sessionId: body.sessionId,
          token: body.tokens?.[key],
          expiresAt: { $gt: now },
        }
        if (body.action === 'acquire') {
          const token = randomUUID()
          await db
            .collection('faanjyut_leases')
            .findOneAndUpdate(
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
          const lease = await db
            .collection('faanjyut_leases')
            .findOneAndUpdate(
              filter,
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
        const current = await FaanJyutCellState.findOne({
          lexemeId: body.lexemeId,
          columnId,
        })
          .session(session)
          .lean()
        currentValues[key] = current?.status?.flags?.explicitlyAbsent
          ? '_'
          : (current?.raw ?? '')
        currentVersions[key] = current?.version ?? 0
        if (
          body.action === 'save' &&
          currentVersions[key] !== body.baseVersions![key]
        )
          throw createError({
            statusCode: 409,
            message: '詞場已變更，請重新載入',
          })
      }
      if (body.action === 'acquire')
        result = {
          tokens,
          values: currentValues,
          baseVersions: currentVersions,
          expiresAt: expiresAt.toISOString(),
        }
      else if (body.action === 'renew')
        result = {
          tokens: body.tokens,
          values: currentValues,
          baseVersions: currentVersions,
          expiresAt: expiresAt.toISOString(),
        }
      else if (body.action === 'release') {
        await db
          .collection('faanjyut_leases')
          .deleteMany(
            {
              lexemeId: body.lexemeId,
              userId: user.id,
              sessionId: body.sessionId,
              token: { $in: Object.values(body.tokens!) },
            },
            { session },
          )
      } else {
        for (const key of keys) {
          const columnId = byKey[key].id,
            value = body.values![key]
          if (value === currentValues[key]) continue
          const filter: any = {
            lexemeId: body.lexemeId,
            columnId,
            version: currentVersions[key],
          }
          await FaanJyutCellState.findOneAndUpdate(
            filter,
            {
              $set: {
                raw: value,
                'status.flags.explicitlyAbsent': false,
                'status.flags.explicitlyCleared': !value,
                'status.flags.modifiedPendingReview': true,
                'status.flags.restoredNull': false,
                editedAfterImport: true,
                updatedBy: user.id,
              },
              $inc: { version: 1 },
              $setOnInsert: {
                id: cellStateId(body.lexemeId, columnId),
                createdBy: user.id,
                'status.workflow': 'unreviewed',
              },
            },
            { session, upsert: currentVersions[key] === 0 },
          )
          currentVersions[key] = (currentVersions[key] ?? 0) + 1
          await db
            .collection('faanjyut_cell_history')
            .insertOne(
              {
                lexemeId: body.lexemeId,
                columnId,
                userId: user.id,
                value,
                previousValue: currentValues[key],
                version: currentVersions[key],
                createdAt: now,
              },
              { session },
            )
          await db
            .collection('faanjyut_events')
            .insertOne(
              {
                type: 'cell.changed',
                payload: {
                  lexemeId: body.lexemeId,
                  columnId,
                  userId: user.id,
                  value,
                  version: currentVersions[key],
                },
                createdAt: now,
                expiresAt: new Date(now.getTime() + 86400000),
              },
              { session },
            )
        }
        row.set('meta.theme', {
          level1: body.values!.DI,
          level2: body.values!.DJ,
          level3: body.values!.DK,
        })
        row.set('meta.editedAfterImport', true)
        await row.save({ session })
        result = { values: body.values, versions: currentVersions }
        await db
          .collection('faanjyut_mutations')
          .insertOne(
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
        await db
          .collection('faanjyut_leases')
          .deleteMany(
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
      for (const key of keys)
        await db
          .collection('faanjyut_events')
          .insertOne(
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
