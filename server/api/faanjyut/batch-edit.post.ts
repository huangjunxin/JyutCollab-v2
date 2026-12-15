import mongoose from 'mongoose'
import { z } from 'zod'
import { FaanJyutColumn } from '../../utils/FaanJyutColumn'
import { Lexeme } from '../../utils/Lexeme'
import { FAANJYUT_SOURCE_BOOK } from '../../../shared/faanjyut'
import { FAANJYUT_METADATA_FIELDS } from '../../../shared/faanjyut-collaboration'
import { workspaceCanEdit } from '../../utils/faanjyut/workspace'
import { parseFaanjyutInput } from '../../utils/faanjyut/http'
import { FaanJyutCellState } from '../../utils/FaanJyutCellState'
import { checkSenseEdits } from '../../utils/faanjyut/sense-check'
import { writeWorkspaceCell } from '../../utils/faanjyut/cell-service'

const Body = z.object({
  sessionId: z.string().min(1).max(128),
  operationId: z.string().uuid().optional(),
  ackWarnings: z.array(z.string()).optional(),
  items: z
    .array(
      z.object({
        lexemeId: z.string().min(1),
        columnId: z.string().min(1),
        value: z.string().max(5000),
        baseVersion: z.number().int().nonnegative(),
        restoreNull: z.boolean().optional(),
      }),
    )
    .min(1)
    .max(200),
})

export default defineEventHandler(async (event) => {
  const user = event.context.auth
  if (!user) throw createError({ statusCode: 401, message: '請先登錄' })
  if (useRuntimeConfig(event).faanjyutWriteEnabled !== true) {
    throw createError({ statusCode: 503, message: '泛粵字表寫入功能未開啟' })
  }
  const body = parseFaanjyutInput(Body, await readBody(event))
  await connectDB()
  const db = mongoose.connection.db!

  const columnIds = [...new Set(body.items.map((item) => item.columnId))]
  const lexemeIds = [...new Set(body.items.map((item) => item.lexemeId))]
  const columns = await FaanJyutColumn.find({
    id: { $in: columnIds }, sourceBook: FAANJYUT_SOURCE_BOOK,
  }).lean()
  const byColumn = new Map(columns.map(c => [c.id, c]))
  const session = await mongoose.connection.startSession()
  try {
    const data = await session.withTransaction(async () => {
      const now = new Date()
      await db.collection<any>('faanjyut_row_gates').bulkWrite(
        lexemeIds.sort().map(_id => ({
          updateOne: { filter: { _id }, update: { $inc: { revision: 1 } }, upsert: true },
        })), { session },
      )
      const lexemes = await Lexeme.find({
        id: { $in: lexemeIds }, 'meta.sourceBook': FAANJYUT_SOURCE_BOOK,
        'status.publicationStatus': { $ne: 'archived' },
      }).session(session).lean()
      const byLexeme = new Map(lexemes.map(l => [l.id, l]))
      const scope = { lexemeId: { $in: lexemeIds }, columnId: { $in: columnIds } }
      const leases = await db.collection('faanjyut_leases')
        .find({ ...scope, expiresAt: { $gt: now } }, { session }).toArray()
      const versions = await FaanJyutCellState.find(scope).select('lexemeId columnId version').session(session).lean()
      const locks = new Map(leases.map(l => [l.lexemeId + ':' + l.columnId, l.name || '協作者']))
      const current = new Map(versions.map(c => [c.lexemeId + ':' + c.columnId, c.version]))
      const skipped = []
      const accepted = []
      for (const item of body.items) {
        const key = item.lexemeId + ':' + item.columnId
        const column = byColumn.get(item.columnId)
        const field = FAANJYUT_METADATA_FIELDS[column?.sourceColumnLetter ?? '']
        let reason = ''
        if (!column || !workspaceCanEdit(column, user)) reason = '此列只讀'
        else if (!byLexeme.has(item.lexemeId)) reason = '詞條已移除'
        else if (field?.startsWith('theme.')) reason = '請使用詞場編輯器'
        else if (field && item.value.trim() === '_') reason = '此列不適用「無此詞」'
        else if (!field && item.value.length > 500) reason = '方音過長'
        else if (locks.has(key)) reason = locks.get(key) + ' 正在編輯'
        else if ((current.get(key) ?? 0) !== item.baseVersion) reason = '此格已有後續修改'
        if (reason) skipped.push({ ...item, reason })
        else accepted.push(item)
      }
      if (accepted.length) await checkSenseEdits(session, accepted, body.ackWarnings)
      const updated = []
      for (const item of accepted) {
        const { lexemeId, columnId, value, baseVersion, restoreNull } = item
        const result = await writeWorkspaceCell({
          session, db, lexeme: byLexeme.get(lexemeId)!, column: byColumn.get(columnId)!,
          rawValue: value, baseVersion, restoreNull, user, now, emitEvent: true, operationId: body.operationId,
        })
        if (result.changed) updated.push({ lexemeId, columnId, ...result })
      }
      return { updated, skipped }
    })
    return { success: true, data }
  } finally {
    await session.endSession()
  }
})
