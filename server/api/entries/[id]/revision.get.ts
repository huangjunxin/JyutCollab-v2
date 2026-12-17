import { EntryRevision } from '../../../utils/EntryRevision'
import { findEntryByIdentifier } from '../../../utils/entryLookup'
import { entryVersion } from '../../../utils/entry-version'

export default defineEventHandler(async (event) => {
  try {
    if (!event.context.auth) {
      throw createError({ statusCode: 401, message: '請先登錄' })
    }

    await connectDB()

    const id = getRouterParam(event, 'id')
    if (!id) {
      throw createError({ statusCode: 400, message: '缺少詞條ID' })
    }

    const entry = await findEntryByIdentifier(id)
    if (!entry) {
      throw createError({ statusCode: 404, message: '詞條不存在' })
    }

    const auth = event.context.auth
    const isOwner = entry.createdBy === auth.id
    const isReviewerOrAdmin = auth.role === 'reviewer' || auth.role === 'admin'
    if (!isOwner && !isReviewerOrAdmin) {
      throw createError({ statusCode: 403, message: '無權查看此詞條的修訂' })
    }

    const pending = await EntryRevision.findOne({ entryId: entry.id, status: 'pending' }).lean()

    return {
      success: true,
      data: pending ? {
        id: pending._id.toString(),
        entryId: pending.entryId,
        baseVersion: pending.baseVersion,
        proposedData: pending.proposedData,
        changedFields: pending.changedFields,
        note: pending.note,
        submittedBy: pending.submittedBy,
        submittedAt: pending.submittedAt?.toISOString?.() ?? pending.submittedAt,
        updatedAt: pending.updatedAt?.toISOString?.() ?? pending.updatedAt,
        stale: entry.status !== 'approved' || pending.baseVersion !== entryVersion(entry)
      } : null
    }
  } catch (error: any) {
    console.error('Get entry revision error:', error)
    if (error.statusCode) throw error
    throw createError({ statusCode: 500, message: '獲取修訂失敗' })
  }
})
