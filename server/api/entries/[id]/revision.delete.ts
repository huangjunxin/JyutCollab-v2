import { EntryRevision } from '../../../utils/EntryRevision'
import { findEntryByIdentifier } from '../../../utils/entryLookup'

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
      throw createError({ statusCode: 403, message: '無權撤回此修訂' })
    }

    const pending = await EntryRevision.findOne({ entryId: entry.id, status: 'pending' })
    if (!pending) {
      throw createError({ statusCode: 404, message: '沒有待審修訂' })
    }

    const withdrawn = await EntryRevision.findOneAndUpdate(
      { _id: pending._id, status: 'pending' },
      { $set: { status: 'withdrawn' } },
      { new: true }
    )
    if (!withdrawn) {
      throw createError({ statusCode: 409, message: '修訂已被處理，請重新整理後再試' })
    }

    return { success: true, message: '修訂已撤回' }
  } catch (error: any) {
    console.error('Withdraw entry revision error:', error)
    if (error.statusCode) throw error
    throw createError({ statusCode: 500, message: '撤回修訂失敗' })
  }
})
