import mongoose from 'mongoose'
import { z } from 'zod'
import { FaanJyutColumn } from '../../utils/FaanJyutColumn'
import { Lexeme } from '../../utils/Lexeme'
import { FAANJYUT_SOURCE_BOOK } from '../../../shared/faanjyut'
import { FAANJYUT_METADATA_FIELDS } from '../../../shared/faanjyut-collaboration'
import { workspaceCanEdit } from '../../utils/faanjyut/workspace'
import { parseFaanjyutInput } from '../../utils/faanjyut/http'
import { writeWorkspaceCell } from '../../utils/faanjyut/cell-service'

const Body = z.object({
  sessionId: z.string().min(1).max(128),
  items: z
    .array(
      z.object({
        lexemeId: z.string().min(1),
        columnId: z.string().min(1),
        value: z.string().max(5000),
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
  const now = new Date()

  const [columns, lexemes, activeLeases] = await Promise.all([
    FaanJyutColumn.find({
      id: { $in: columnIds },
      sourceBook: FAANJYUT_SOURCE_BOOK,
    }).lean(),
    Lexeme.find({
      id: { $in: lexemeIds },
      'meta.sourceBook': FAANJYUT_SOURCE_BOOK,
      'status.publicationStatus': { $ne: 'archived' },
    }).lean(),
    db
      .collection('faanjyut_leases')
      .find({
        lexemeId: { $in: lexemeIds },
        columnId: { $in: columnIds },
        expiresAt: { $gt: now },
      })
      .toArray(),
  ])

  const colMap = new Map(columns.map((c) => [c.id, c]))
  const lexMap = new Map(lexemes.map((l) => [l.id, l]))
  const lockedByPeer = new Map<string, string>()
  for (const lease of activeLeases) {
    if (lease.userId !== user.id || lease.sessionId !== body.sessionId) {
      lockedByPeer.set(
        `${lease.lexemeId}:${lease.columnId}`,
        lease.name || '協作者',
      )
    }
  }

  const updated: Array<{
    lexemeId: string
    columnId: string
    value: string
    previousValue: string
    version: number
  }> = []
  const skipped: Array<{ lexemeId: string; columnId: string; reason: string }> = []

  const session = await mongoose.connection.startSession()
  try {
    await session.withTransaction(async () => {
      for (const item of body.items) {
        const col = colMap.get(item.columnId)
        const lex = lexMap.get(item.lexemeId)
        if (!col || !lex || !workspaceCanEdit(col, user)) {
          skipped.push({ lexemeId: item.lexemeId, columnId: item.columnId, reason: '無權編輯' })
          continue
        }
        const field = FAANJYUT_METADATA_FIELDS[col.sourceColumnLetter ?? '']
        if (field?.startsWith('theme.')) {
          skipped.push({ lexemeId: item.lexemeId, columnId: item.columnId, reason: '詞場列請用詞場編輯器' })
          continue
        }
        if (!field && col.sourceRole !== 'domestic' && col.sourceRole !== 'external') {
          skipped.push({ lexemeId: item.lexemeId, columnId: item.columnId, reason: '此格不可編輯' })
          continue
        }
        const peer = lockedByPeer.get(`${item.lexemeId}:${item.columnId}`)
        if (peer) {
          skipped.push({ lexemeId: item.lexemeId, columnId: item.columnId, reason: `${peer} 正在編輯` })
          continue
        }

        const res = await writeWorkspaceCell({
          session,
          db,
          lexeme: lex as any,
          column: col as any,
          rawValue: item.value,
          user,
          now,
          emitEvent: true,
        })
        if (res.changed) {
          updated.push({
            lexemeId: item.lexemeId,
            columnId: item.columnId,
            value: res.value,
            previousValue: res.previousValue,
            version: res.version,
          })
        }
      }
    })
  } finally {
    await session.endSession()
  }

  return { success: true, data: { updated, skipped } }
})
