import mongoose from 'mongoose'
import { z } from 'zod'
import { FaanJyutColumn } from '../../utils/FaanJyutColumn'
import { FaanJyutCellState } from '../../utils/FaanJyutCellState'
import { Lexeme } from '../../utils/Lexeme'
import { FAANJYUT_SOURCE_BOOK } from '../../../shared/faanjyut'
import { FAANJYUT_METADATA_FIELDS } from '../../../shared/faanjyut-collaboration'
import {
  parseFaanjyutSenses,
  parseFaanjyutSenseReferences,
  getFaanjyutSenseReferenceWarnings,
} from '../../../shared/faanjyut-senses'
import {
  workspaceCanEdit,
  normalizeDefinition,
} from '../../utils/faanjyut/workspace'
import { parseFaanjyutInput } from '../../utils/faanjyut/http'
import {
  resolveCellCurrentValue,
  writeWorkspaceCell,
} from '../../utils/faanjyut/cell-service'

const Body = z.object({
  lexemeId: z.string().min(1),
  columnId: z.string().min(1),
  sessionId: z.string().min(1),
  token: z.string().min(1),
  baseVersion: z.number().int().min(0),
  mutationId: z.string().min(1).max(128),
  value: z.string().max(5000),
  ackWarnings: z.boolean().optional(),
})

export default defineEventHandler(async (event) => {
  const user = event.context.auth
  if (!user) throw createError({ statusCode: 401, message: '請先登錄' })
  if (useRuntimeConfig(event).faanjyutWriteEnabled !== true)
    throw createError({ statusCode: 503, message: '泛粵字表寫入功能未開啟' })
  const body = parseFaanjyutInput(Body, await readBody(event))
  await connectDB()
  const db = mongoose.connection.db!
  const mutations = db.collection<any>('faanjyut_mutations')

  const matchPriorMutation = (prior: any) => {
    if (
      prior.lexemeId !== body.lexemeId ||
      prior.columnId !== body.columnId ||
      prior.value !== body.value
    )
      throw createError({ statusCode: 409, message: '修改識別碼已使用' })
    return prior.result
  }

  const prior = await mutations.findOne({
    userId: user.id,
    mutationId: body.mutationId,
  })
  if (prior) return { success: true, data: matchPriorMutation(prior) }

  const column = await FaanJyutColumn.findOne({
    id: body.columnId,
    sourceBook: FAANJYUT_SOURCE_BOOK,
  }).lean()
  if (!column || !workspaceCanEdit(column, user))
    throw createError({ statusCode: 403, message: '此格不可編輯' })
  const field = FAANJYUT_METADATA_FIELDS[column.sourceColumnLetter ?? '']
  if (!field && column.sourceRole !== 'domestic' && column.sourceRole !== 'external')
    throw createError({ statusCode: 403, message: '此格不可編輯' })
  if (!field && body.value.length > 500)
    throw createError({ statusCode: 400, message: '內容過長' })
  if (field?.startsWith('theme.'))
    throw createError({ statusCode: 400, message: '請使用詞場編輯器' })
  if (field === 'definitionRaw') {
    const warnings = parseFaanjyutSenses(body.value).warnings
    if (warnings.length && !body.ackWarnings)
      throw createError({
        statusCode: 422,
        message: warnings.join('；'),
        data: { warnings },
      })
  }

  const value =
    field === 'definitionRaw'
      ? normalizeDefinition(body.value)
      : body.value.trim()

  let finalResult: any = {
    lexemeId: body.lexemeId,
    columnId: body.columnId,
    value,
    version: body.baseVersion + 1,
    mutationId: body.mutationId,
  }

  const session = await mongoose.connection.startSession()
  try {
    await session.withTransaction(async () => {
      const now = new Date()
      await db
        .collection('faanjyut_row_gates')
        .updateOne(
          { _id: body.lexemeId } as any,
          { $inc: { revision: 1 } },
          { upsert: true, session },
        )

      // 事務內二次冪等檢查，消除併發重試競態
      const txPrior = await mutations.findOne(
        { userId: user.id, mutationId: body.mutationId },
        { session },
      )
      if (txPrior) {
        finalResult = matchPriorMutation(txPrior)
        return
      }

      const lease = await db
        .collection('faanjyut_leases')
        .findOneAndUpdate(
          {
            lexemeId: body.lexemeId,
            columnId: body.columnId,
            userId: user.id,
            sessionId: body.sessionId,
            token: body.token,
            expiresAt: { $gt: now },
          },
          { $set: { checkedAt: now } },
          { session, returnDocument: 'after' },
        )
      if (!lease)
        throw createError({ statusCode: 409, message: '編輯權已過期' })

      const row = await Lexeme.findOne({
        id: body.lexemeId,
        'meta.sourceBook': FAANJYUT_SOURCE_BOOK,
        'status.publicationStatus': { $ne: 'archived' },
      })
        .session(session)
        .lean()
      if (!row) throw createError({ statusCode: 409, message: '詞條已移除' })

      const current = await resolveCellCurrentValue({
        lexemeId: body.lexemeId,
        column,
        session,
      })
      if (current.version !== body.baseVersion)
        throw createError({
          statusCode: 409,
          message: '此格已被修改，請重新載入',
        })

      if (field === 'definitionRaw' && current.value !== value && !body.ackWarnings) {
        const senses = parseFaanjyutSenses(value).senses
        const oldSenses = parseFaanjyutSenses(current.value).senses
        const referenceColumns = await FaanJyutColumn.find({
          sourceBook: FAANJYUT_SOURCE_BOOK,
          id: { $ne: body.columnId },
          status: 'active',
        })
          .select('id label')
          .session(session)
          .lean()
        const references = await FaanJyutCellState.find({
          lexemeId: body.lexemeId,
          columnId: { $in: referenceColumns.map((item) => item.id) },
          'status.flags.explicitlyAbsent': { $ne: true },
          'status.flags.explicitlyCleared': { $ne: true },
        })
          .session(session)
          .lean()
        const warnings = references.flatMap((cell) =>
          getFaanjyutSenseReferenceWarnings(cell.raw ?? '', senses).map(
            (warning) =>
              `${referenceColumns.find((item) => item.id === cell.columnId)?.label ?? cell.columnId}：${warning}`,
          ),
        )
        if (
          oldSenses.length !== senses.length &&
          references.some(
            (cell) => parseFaanjyutSenseReferences(cell.raw ?? '').length > 0,
          )
        )
          warnings.unshift('義項數量已改變，請檢查本行圈號引用')
        if (warnings.length)
          throw createError({
            statusCode: 422,
            message: warnings.join('；'),
            data: { warnings },
          })
      }

      const writeRes = await writeWorkspaceCell({
        session,
        db,
        lexeme: row as any,
        column: column as any,
        rawValue: body.value,
        user,
        baseVersion: body.baseVersion,
        now,
      })

      finalResult = {
        lexemeId: body.lexemeId,
        columnId: body.columnId,
        value: writeRes.value,
        version: writeRes.version,
        mutationId: body.mutationId,
      }

      await mutations.insertOne(
        {
          userId: user.id,
          mutationId: body.mutationId,
          lexemeId: body.lexemeId,
          columnId: body.columnId,
          value: body.value,
          result: finalResult,
          createdAt: now,
        },
        { session },
      )
      await db.collection('faanjyut_leases').deleteOne(
        {
          lexemeId: body.lexemeId,
          columnId: body.columnId,
          userId: user.id,
          sessionId: body.sessionId,
          token: body.token,
        },
        { session },
      )
      await db.collection('faanjyut_events').insertOne(
        {
          type: 'lease.changed',
          payload: {
            action: 'release',
            lexemeId: body.lexemeId,
            columnId: body.columnId,
            userId: user.id,
            sessionId: body.sessionId,
          },
          createdAt: now,
          expiresAt: new Date(now.getTime() + 86400000),
        },
        { session },
      )
      if (writeRes.changed) {
        await db.collection('faanjyut_events').insertOne(
          {
            type: 'cell.changed',
            payload: { ...finalResult, userId: user.id },
            createdAt: now,
            expiresAt: new Date(now.getTime() + 86400000),
          },
          { session },
        )
      }
    })
    return { success: true, data: finalResult }
  } finally {
    await session.endSession()
  }
})
