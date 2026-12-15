import mongoose from 'mongoose'
import { actorNames } from '../../utils/faanjyut/actors'
import { Lexeme } from '../../utils/Lexeme'
import { z } from 'zod'
import { parseFaanjyutInput } from '../../utils/faanjyut/http'

const Query = z.object({ lexemeId: z.string().min(1) })

export default defineEventHandler(async (event) => {
  if (!event.context.auth)
    throw createError({ statusCode: 401, message: '請先登錄' })
  const { lexemeId } = parseFaanjyutInput(Query, getQuery(event))
  await connectDB()
  const history = await mongoose.connection
    .db!.collection('faanjyut_row_history')
    .find(
      { $or: [{ sourceId: lexemeId }, { targetId: lexemeId }] },
      { projection: { beforeCells: 0, afterVersions: 0 } },
    )
    .sort({ createdAt: -1 })
    .limit(100)
    .toArray()
  const ids = [...new Set(history.flatMap(item => [item.sourceId, item.targetId]).filter(Boolean))]
  const [names, rows] = await Promise.all([
    actorNames(history),
    Lexeme.find({ id: { $in: ids } }).select('id meta.sourceKey meta.representativeChar').lean(),
  ])
  const labels = new Map(rows.map(row => [row.id, [row.meta?.representativeChar?.display, row.meta?.sourceKey].filter(Boolean).join(' · ')]))
  return { success: true, data: { history: history.map(item => ({
    ...item,
    userDisplay: names.get(item.userId) || item.userId,
    sourceLabel: labels.get(item.sourceId) || item.sourceId,
    targetLabel: labels.get(item.targetId) || item.targetId,
  })) } }
})
