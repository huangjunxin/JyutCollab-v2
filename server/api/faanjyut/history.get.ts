import mongoose from 'mongoose'
import { z } from 'zod'
import { Lexeme } from '../../utils/Lexeme'
import { FaanJyutCellState } from '../../utils/FaanJyutCellState'
import { actorNames } from '../../utils/faanjyut/actors'
import { parseFaanjyutInput } from '../../utils/faanjyut/http'

const Query = z.object({
  lexemeId: z.string().min(1),
  columnId: z.string().min(1).optional(),
  skip: z.coerce.number().int().min(0).default(0),
})

const PAGE = 60

export default defineEventHandler(async (event) => {
  if (!event.context.auth) throw createError({ statusCode: 401, message: '請先登錄' })
  const { skip, lexemeId, columnId } = parseFaanjyutInput(Query, getQuery(event))
  await connectDB()
  const db = mongoose.connection.db!
  const direction = { $sort: { createdAt: -1, _id: -1 } }
  const address = columnId ? { lexemeId, columnId } : { lexemeId }
  const docs = await db.collection('faanjyut_cell_history').aggregate([
    { $match: address },
    direction,
    { $limit: skip + PAGE + 1 },
    ...(!columnId ? [{
      $unionWith: {
        coll: 'faanjyut_row_history',
        pipeline: [
          { $match: { $or: [{ sourceId: lexemeId }, { targetId: lexemeId }] } },
          { $project: { beforeCells: 0, afterVersions: 0 } },
          direction,
          { $limit: skip + PAGE + 1 },
        ],
      },
    }, direction] : []),
    { $skip: skip },
    { $limit: PAGE + 1 },
  ]).toArray()

  const page = docs.slice(0, PAGE)
  const ids = [...new Set(page.flatMap((item) => [item.sourceId, item.targetId]).filter(Boolean))]
  const columnIds = [...new Set(page.map((item) => item.columnId).filter(Boolean))]
  const [names, rows, versions, latestSplit] = await Promise.all([
    actorNames(page),
    ids.length ? Lexeme.find({ id: { $in: ids } }).select('id meta.sourceKey meta.representativeChar status.publicationStatus').lean() : [],
    FaanJyutCellState.find({ lexemeId, columnId: { $in: columnIds } }).select('columnId version').lean(),
    !columnId ? db.collection('faanjyut_row_history').findOne(
      { sourceId: lexemeId, action: 'split', undoneAt: { $exists: false } },
      { sort: { createdAt: -1 }, projection: { _id: 1 } },
    ) : null,
  ])
  const byId = new Map(rows.map((row) => [row.id, {
    label: [row.meta?.representativeChar?.display, row.meta?.sourceKey].filter(Boolean).join(' · ') || row.id,
    archived: row.status?.publicationStatus === 'archived',
  }]))
  const current = new Map(versions.map((cell) => [cell.columnId, cell.version]))
  return {
    success: true,
    data: {
      history: page.map(({ _id, ...doc }) => ({
        ...doc,
        id: String(_id),
        userDisplay: names.get(doc.userId) || doc.userId,
        ...(doc.action ? {
          source: byId.get(doc.sourceId),
          target: byId.get(doc.targetId),
          canUndoSplit: latestSplit?._id.equals(_id) ?? false,
        } : {
          currentVersion: current.get(doc.columnId) ?? 0,
        }),
      })),
      hasMore: docs.length > PAGE,
    },
  }
})
