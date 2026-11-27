import { FaanJyutExportBatch } from '../../../utils/FaanJyutExportBatch'
import { connectDB } from '../../../utils/db'
import { summarizeExportBatch } from '../../../utils/faanjyut/export-backup'

export default defineEventHandler(async (event) => {
  if (!event.context.auth) throw createError({ statusCode: 401, message: '請先登錄' })
  if (event.context.auth.role !== 'admin') throw createError({ statusCode: 403, message: '無權查看導出歷史' })
  await connectDB()
  const batch = await FaanJyutExportBatch.findOne({ id: getRouterParam(event, 'id') }).lean()
  if (!batch) throw createError({ statusCode: 404, message: '導出批次不存在' })
  return { success: true, data: summarizeExportBatch(batch as never) }
})
