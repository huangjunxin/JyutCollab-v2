import { z } from 'zod'
import mongoose from 'mongoose'
import { cellStateId } from '../../utils/faanjyut/stable-id'
import { Lexeme } from '../../utils/Lexeme'
import { Entry } from '../../utils/Entry'
import { FaanJyutColumn } from '../../utils/FaanJyutColumn'
import { FaanJyutCellState } from '../../utils/FaanJyutCellState'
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

export default defineEventHandler(async (event) => {
  if (!event.context.auth)
    throw createError({ statusCode: 401, message: '請先登錄' })
  const { ids, columnIds, trash } = parseFaanjyutInput(
    Body,
    await readBody(event),
  )
  await connectDB()
  const [lexemes, columns, cells, entries] = await Promise.all([
    Lexeme.find({
      id: { $in: ids },
      'meta.sourceBook': FAANJYUT_SOURCE_BOOK,
      'status.publicationStatus': trash ? 'archived' : { $ne: 'archived' },
    })
      .select('id meta.sourceKey meta.definitionRaw meta.representativeChar')
      .lean(),
    FaanJyutColumn.find({
      id: { $in: columnIds },
      sourceBook: FAANJYUT_SOURCE_BOOK,
    })
      .select('id sourceRole dialectId')
      .lean(),
    FaanJyutCellState.find({
      lexemeId: { $in: ids },
      columnId: { $in: columnIds },
    })
      .select('lexemeId columnId raw status.flags version')
      .lean(),
    columnIds.length
      ? Entry.find({ lexemeId: { $in: ids }, sourceBook: FAANJYUT_SOURCE_BOOK })
          .select('lexemeId dialect.name phonetic.original')
          .lean()
      : [],
  ])
  const rows = pivotMatrix({ lexemes, columns, cells, entries })
  const visibleIds = rows.map((row) => row.id)
  const cellIds = visibleIds.flatMap((id) =>
    columnIds.map((columnId) => cellStateId(id, columnId)),
  )
  const counts = cellIds.length
    ? await mongoose.connection
        .db!.collection('faanjyut_comments')
        .aggregate([
          {
            $match: {
              targetType: 'cell',
              targetId: { $in: cellIds },
              deletedAt: { $exists: false },
            },
          },
          { $group: { _id: '$targetId', count: { $sum: 1 } } },
        ])
        .toArray()
    : []
  const countById = new Map(counts.map((item) => [item._id, item.count]))
  const rowMap = new Map(rows.map((row) => {
    const cells: Record<string, Pick<MatrixCellView, 'state' | 'raw' | 'version'> & {
      commentCount?: number
    }> = {}
    for (const [columnId, { state, raw, version }] of Object.entries(row.cells)) {
      const commentCount = countById.get(cellStateId(row.id, columnId))
      if (state === 'null' && !version && !commentCount) continue
      cells[columnId] = { state, raw, version, commentCount }
    }
    return [row.id, {
      id: row.id,
      sourceKey: row.sourceKey,
      definitionRaw: row.definitionRaw,
      representativeChar: row.representativeChar,
      cells,
    }] as const
  }))
  const leases = visibleIds.length && columnIds.length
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
