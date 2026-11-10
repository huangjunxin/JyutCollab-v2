import mongoose from 'mongoose'
import { z } from 'zod'
import { FaanJyutColumn } from '../../utils/FaanJyutColumn'
import { FaanJyutCellState } from '../../utils/FaanJyutCellState'
import { Lexeme } from '../../utils/Lexeme'
import { EditHistory } from '../../utils/EditHistory'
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
import {
  adaptMongooseCellsDb,
  adaptMongooseCellsTx,
} from '../../utils/faanjyut/mongo-db'
import { runCellBatch } from '../../utils/faanjyut/cells'
import { buildCompositePronunciation } from '../../utils/faanjyut/composite'
import { cellStateId } from '../../utils/faanjyut/stable-id'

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
  const body = Body.parse(await readBody(event))
  await connectDB()
  const db = mongoose.connection.db!
  const mutations = db.collection<any>('faanjyut_mutations')
  const prior = await mutations.findOne({
    userId: user.id,
    mutationId: body.mutationId,
  })
  if (prior) {
    if (
      prior.lexemeId !== body.lexemeId ||
      prior.columnId !== body.columnId ||
      prior.value !== body.value
    )
      throw createError({ statusCode: 409, message: '修改識別碼已使用' })
    return { success: true, data: prior.result }
  }
  const column = await FaanJyutColumn.findOne({
    id: body.columnId,
    sourceBook: FAANJYUT_SOURCE_BOOK,
  }).lean()
  if (!column || !workspaceCanEdit(column, user))
    throw createError({ statusCode: 403, message: '此格不可編輯' })
  const field = FAANJYUT_METADATA_FIELDS[column.sourceColumnLetter ?? '']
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
  const op = value === '' ? 'clear' : value === '_' ? 'absent' : 'set'
  const result = {
    lexemeId: body.lexemeId,
    columnId: body.columnId,
    value,
    version: body.baseVersion + 1,
    mutationId: body.mutationId,
  }
  const baseDb = adaptMongooseCellsDb(mongoose.connection)
  const session = await mongoose.connection.startSession()
  try {
    const runInTransaction = async (fn: (tx: any) => Promise<any>) => {
      let output: any
      await session.withTransaction(async () => {
        const now = new Date()
        await db
          .collection('faanjyut_row_gates')
          .updateOne(
            { _id: body.lexemeId } as any,
            { $inc: { revision: 1 } },
            { upsert: true, session },
          )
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
        }).session(session)
        if (!row) throw createError({ statusCode: 409, message: '詞條已移除' })
        const previous = await FaanJyutCellState.findOne({
          lexemeId: body.lexemeId,
          columnId: body.columnId,
        })
          .session(session)
          .lean()
        if ((previous?.version ?? 0) !== body.baseVersion)
          throw createError({
            statusCode: 409,
            message: '此格已被修改，請重新載入',
          })
        const previousValue = previous?.status?.flags?.explicitlyAbsent
          ? '_'
          : previous?.status?.flags?.explicitlyCleared
            ? ''
            : (previous?.raw ?? '')
        if (previousValue === value) {
          result.version = body.baseVersion
          await mutations.insertOne(
            {
              userId: user.id,
              mutationId: body.mutationId,
              lexemeId: body.lexemeId,
              columnId: body.columnId,
              value: body.value,
              result,
              createdAt: now,
            },
            { session },
          )
          await db
            .collection('faanjyut_leases')
            .deleteOne(
              {
                lexemeId: body.lexemeId,
                columnId: body.columnId,
                userId: user.id,
                sessionId: body.sessionId,
                token: body.token,
              },
              { session },
            )
          await db
            .collection('faanjyut_events')
            .insertOne(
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
          output = { ok: true, lexemeId: body.lexemeId }
          return
        }
        if (field === 'definitionRaw' && !body.ackWarnings) {
          const senses = parseFaanjyutSenses(value).senses
          const oldSenses = parseFaanjyutSenses(previous?.raw ?? '').senses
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
        if (field) {
          const filter: any = {
            lexemeId: body.lexemeId,
            columnId: body.columnId,
            version: body.baseVersion,
          }
          const flags = {
            explicitlyAbsent: op === 'absent',
            explicitlyCleared: op === 'clear',
            modifiedPendingReview: true,
          }
          await FaanJyutCellState.findOneAndUpdate(
            filter,
            {
              $set: {
                raw: op === 'set' ? value : '',
                'status.flags.explicitlyAbsent': flags.explicitlyAbsent,
                'status.flags.explicitlyCleared': flags.explicitlyCleared,
                'status.flags.modifiedPendingReview': true,
                'status.flags.restoredNull': false,
                editedAfterImport: true,
                updatedBy: user.id,
              },
              $inc: { version: 1 },
              $setOnInsert: {
                id: cellStateId(body.lexemeId, body.columnId),
                createdBy: user.id,
                'status.workflow': 'unreviewed',
              },
            },
            { upsert: body.baseVersion === 0, session },
          )
          const projected =
            field === 'compositePronunciation'
              ? buildCompositePronunciation(value)
              : field === 'representativeChar'
                ? value
                  ? { raw: value, display: value }
                  : null
                : op === 'set'
                  ? value
                  : ''
          row.set(`meta.${field}`, projected)
          row.set('meta.editedAfterImport', true)
          await row.save({ session })
          await EditHistory.create(
            [
              {
                entryId: `faanjyut:${body.lexemeId}:${body.columnId}`,
                userId: user.id,
                beforeSnapshot: { value: previous?.raw ?? '' },
                afterSnapshot: { value },
                changedFields: [field],
                action: 'update',
              },
            ],
            { session },
          )
          output = result
        } else {
          output = await fn(adaptMongooseCellsTx(session, db))
        }
        await db
          .collection('faanjyut_cell_history')
          .insertOne(
            {
              lexemeId: body.lexemeId,
              columnId: body.columnId,
              userId: user.id,
              value,
              previousValue: previous?.status?.flags?.explicitlyAbsent
                ? '_'
                : (previous?.raw ?? ''),
              version: result.version,
              createdAt: now,
            },
            { session },
          )
        await mutations.insertOne(
          {
            userId: user.id,
            mutationId: body.mutationId,
            lexemeId: body.lexemeId,
            columnId: body.columnId,
            value: body.value,
            result,
            createdAt: now,
          },
          { session },
        )
        await db
          .collection('faanjyut_leases')
          .deleteOne(
            {
              lexemeId: body.lexemeId,
              columnId: body.columnId,
              userId: user.id,
              sessionId: body.sessionId,
              token: body.token,
            },
            { session },
          )
        await db
          .collection('faanjyut_events')
          .insertOne(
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
        await db
          .collection('faanjyut_events')
          .insertOne(
            {
              type: 'cell.changed',
              payload: { ...result, userId: user.id },
              createdAt: now,
              expiresAt: new Date(now.getTime() + 86400000),
            },
            { session },
          )
      })
      return output
    }
    if (field) await runInTransaction(async () => result)
    else {
      const response = await runCellBatch(
        { ...baseDb, withTransaction: runInTransaction },
        {
          edits: [
            {
              lexemeId: body.lexemeId,
              columnId: body.columnId,
              ...(column.dialectId ? { dialectId: column.dialectId } : {}),
              op,
              ...(op === 'set' ? { raw: value } : {}),
              baseVersion: body.baseVersion,
            },
          ],
          user,
        },
      )
      if (!response.results[0]?.ok)
        throw createError({
          statusCode: 409,
          message: response.results[0]?.error ?? '儲存失敗',
        })
    }
    return { success: true, data: result }
  } finally {
    await session.endSession()
  }
})
