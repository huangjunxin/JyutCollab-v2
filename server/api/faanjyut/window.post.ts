import { withdrawable } from '../../utils/faanjyut/access'
import { actorNames } from '../../utils/faanjyut/actors'
import { z } from 'zod'
import mongoose from 'mongoose'
import { cellStateId } from '../../utils/faanjyut/stable-id'
import { Lexeme } from '../../utils/Lexeme'
import { Entry } from '../../utils/Entry'
import { FaanJyutColumn } from '../../utils/FaanJyutColumn'
import { FaanJyutCellState } from '../../utils/FaanJyutCellState'
import { FaanJyutLink } from '../../utils/FaanJyutLink'
import { FAANJYUT_SOURCE_BOOK } from '../../../shared/faanjyut'
import { pivotMatrix, type MatrixCellView } from '../../utils/faanjyut/matrix'
import { parseFaanjyutInput } from '../../utils/faanjyut/http'

const Body = z.object({
  ids: z
    .array(z.string().min(1))
    .max(120)
    .transform((arr) => [...new Set(arr)]),
  columnIds: z
    .array(z.string().min(1))
    .max(250)
    .transform((arr) => [...new Set(arr)]),
  trash: z.boolean().optional().default(false),
})

import { may } from '../../../shared/faanjyut-access'

export default defineEventHandler(async (event) => {
  if (!event.context.auth)
    throw createError({ statusCode: 401, message: '請先登錄' })
  const { ids, columnIds, trash } = parseFaanjyutInput(
    Body,
    await readBody(event),
  )
  await connectDB()
  const [lexemes, columns, cells, entries, links] = await Promise.all([
    Lexeme.find({
      id: { $in: ids },
      'meta.sourceBook': FAANJYUT_SOURCE_BOOK,
      'status.publicationStatus': trash ? 'archived' : { $ne: 'archived' },
    })
      .select('id meta')
      .lean(),
    FaanJyutColumn.find({
      id: { $in: columnIds },
      sourceBook: FAANJYUT_SOURCE_BOOK,
    })
      .select('id sourceRole dialectId sourceColumnLetter')
      .lean(),
    FaanJyutCellState.find({
      lexemeId: { $in: ids },
      columnId: { $in: columnIds },
    })
      .select('lexemeId columnId raw status.flags version source.sourceCell')
      .lean(),
    columnIds.length
      ? Entry.find({ lexemeId: { $in: ids }, sourceBook: FAANJYUT_SOURCE_BOOK })
          .select('lexemeId dialect.name phonetic.original meta.sourceCell')
          .lean()
      : [],
    ids.length
      ? FaanJyutLink.find({ fromLexemeId: { $in: ids } })
          .select('id fromLexemeId toLexemeId targetKey targetRaw type status')
          .lean()
      : [],
  ])
  const rows = pivotMatrix({ lexemes, columns, cells, entries })
  const lexemeById = new Map(lexemes.map((l: any) => [l.id, l]))
  const linksByLexeme = new Map<string, any[]>()
  for (const link of links as any[]) {
    const arr = linksByLexeme.get(link.fromLexemeId) ?? []
    arr.push({
      id: link.id,
      toLexemeId: link.toLexemeId ?? null,
      targetKey: link.targetKey ?? null,
      targetRaw: link.targetRaw ?? null,
      type: link.type ?? null,
      broken: link.status === 'broken',
      unresolved: link.status === 'unresolved',
    })
    linksByLexeme.set(link.fromLexemeId, arr)
  }

  const visibleIds = rows.map((row) => row.id)
  const cellIds = visibleIds.flatMap((id) =>
    columnIds.map((columnId) => cellStateId(id, columnId)),
  )
  const counts = visibleIds.length
    ? await mongoose.connection
        .db!.collection('faanjyut_comments')
        .aggregate([
          {
            $match: {
              $or: [
                { targetType: 'cell', targetId: { $in: cellIds } },
                { targetType: 'lexeme', targetId: { $in: visibleIds } },
              ],
              deletedAt: { $exists: false },
            },
          },
          { $group: { _id: '$targetId', count: { $sum: 1 }, pending: { $sum: { $cond: ['$isResolved', 0, 1] } } } },
        ])
        .toArray()
    : []
  const countById = new Map(counts.map((item) => [item._id, { commentCount: item.count, unresolvedCount: item.pending }]))
  const archived = trash ? await mongoose.connection.db!.collection('faanjyut_row_history')
    .find({ $or: [
      { sourceId: { $in: visibleIds }, action: { $in: ['delete', 'merge'] } },
      { targetId: { $in: visibleIds }, action: 'undoSplit' },
    ] }, { projection: { action: 1, sourceId: 1, targetId: 1, userId: 1, createdAt: 1 } })
    .sort({ createdAt: 1 }).toArray() : []
  const actors = await actorNames(archived)
  const byRow = new Map(archived.map(e => [e.action === 'undoSplit' ? e.targetId : e.sourceId, e]))
  const user = event.context.auth
  const retractable = !trash && !may(user, 'delete') && may(user, 'withdraw')
    ? await withdrawable(lexemes, user.id) : new Set<string>()
  const rowMap = new Map(
    rows.map((row) => {
      const cellsMap: Record<
        string,
        Pick<MatrixCellView, 'state' | 'raw' | 'version'> & {
          commentCount?: number
          unresolvedCount?: number
        }
      > = {}
      for (const [columnId, { state, raw, version }] of Object.entries(
        row.cells,
      )) {
        const counts = countById.get(cellStateId(row.id, columnId))
        if (state === 'null' && !version && !counts) continue
        cellsMap[columnId] = { state, raw, version, ...counts }
      }
      const rawLex = lexemeById.get(row.id)
      const meta = rawLex?.meta as { mergedInto?: string; splitRevertedInto?: string } | undefined
      const item = byRow.get(row.id)
      const archive = trash ? {
        reason: meta?.splitRevertedInto ? '已還原拆分' : meta?.mergedInto ? '已合併至 ' + meta.mergedInto : '已刪除',
        canRestore: !meta?.splitRevertedInto,
        createdAt: item?.createdAt,
        userDisplay: actors.get(item?.userId) || item?.userId,
      } : undefined
      return [
        row.id,
        {
          id: row.id,
          archive,
          canWithdraw: retractable.has(row.id),
          ...countById.get(row.id),
          sourceKey: row.sourceKey,
          definitionRaw: row.definitionRaw,
          representativeChar: row.representativeChar,
          sourceRow: rawLex?.meta?.sourceRow,
          compositePronunciation: rawLex?.meta?.compositePronunciation,
          theme: rawLex?.meta?.theme,
          links: linksByLexeme.get(row.id) ?? [],
          cells: cellsMap,
        },
      ] as const
    }),
  )
  const leases =
    visibleIds.length && columnIds.length
      ? await mongoose.connection
          .db!.collection('faanjyut_leases')
          .find(
            {
              lexemeId: { $in: visibleIds },
              columnId: { $in: columnIds },
              expiresAt: { $gt: new Date() },
            },
            { projection: { _id: 0, token: 0 } },
          )
          .toArray()
      : []
  return {
    success: true,
    data: {
      leases,
      rows: ids.map((id) => rowMap.get(id)).filter(Boolean),
      deletedIds: ids.filter((id) => !rowMap.has(id)),
    },
  }
})
