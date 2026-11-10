import { z } from 'zod'
import mongoose from 'mongoose'
import { cellStateId } from '../../utils/faanjyut/stable-id'
import { Lexeme } from '../../utils/Lexeme'
import { Entry } from '../../utils/Entry'
import { FaanJyutColumn } from '../../utils/FaanJyutColumn'
import { FaanJyutCellState } from '../../utils/FaanJyutCellState'
import { FAANJYUT_SOURCE_BOOK } from '../../../shared/faanjyut'
import { pivotMatrix } from '../../utils/faanjyut/matrix'

const Body = z.object({
  ids: z.array(z.string().min(1)).max(120),
  columnIds: z.array(z.string().min(1)),
})
export default defineEventHandler(async (event) => {
  if (!event.context.auth)
    throw createError({ statusCode: 401, message: '請先登錄' })
  const { ids, columnIds } = Body.parse(await readBody(event))
  await connectDB()
  const [lexemes, columns, cells, entries] = await Promise.all([
    Lexeme.find({
      id: { $in: ids },
      'meta.sourceBook': FAANJYUT_SOURCE_BOOK,
    }).lean(),
    FaanJyutColumn.find({
      id: { $in: columnIds },
      sourceBook: FAANJYUT_SOURCE_BOOK,
    }).lean(),
    FaanJyutCellState.find({
      lexemeId: { $in: ids },
      columnId: { $in: columnIds },
    }).lean(),
    Entry.find({ lexemeId: { $in: ids }, sourceBook: FAANJYUT_SOURCE_BOOK })
      .select(
        'lexemeId dialect.name phonetic.original meta.sourceCell meta.editedAfterImport',
      )
      .lean(),
  ])
  const rows = pivotMatrix({ lexemes, columns, cells, entries })
  const cellIds = ids.flatMap((id) =>
    columnIds.map((columnId) => cellStateId(id, columnId)),
  )
  const counts = await mongoose.connection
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
  const countById = new Map(counts.map((item) => [item._id, item.count]))
  const stateById = new Map(
    cells.map((cell) => [`${cell.lexemeId}:${cell.columnId}`, cell]),
  )
  for (const row of rows)
    for (const columnId of columnIds) {
      const cell = row.cells[columnId]
      if (!cell) continue
      const state = stateById.get(`${row.id}:${columnId}`)
      Object.assign(cell, {
        commentCount: countById.get(cellStateId(row.id, columnId)) ?? 0,
        updatedBy: state?.updatedBy,
        updatedAt: state?.updatedAt,
      })
    }
  const rowMap = new Map(rows.map((row) => [row.id, row]))
  const leases = await mongoose.connection
    .db!.collection('faanjyut_leases')
    .find(
      {
        lexemeId: { $in: ids },
        columnId: { $in: columnIds },
        expiresAt: { $gt: new Date() },
      },
      { projection: { _id: 0, token: 0 } },
    )
    .toArray()
  return {
    success: true,
    data: {
      leases,
      rows: ids.map((id) => rowMap.get(id)).filter(Boolean),
      deletedIds: ids.filter(
        (id) =>
          !rowMap.has(id) || rowMap.get(id)?.publicationStatus === 'archived',
      ),
    },
  }
})
