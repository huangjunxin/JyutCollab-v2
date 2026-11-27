import { canContributeToDialect } from '../../../utils/auth'
import { entryVersion } from '../../../utils/entry-version'
import { isValidObjectId } from '../../../utils/validation'
import { assertNotFaanJyutEntry } from '../../../utils/faanjyut/intercept'

export default defineEventHandler(async (event) => {
  try {
    if (!event.context.auth) {
      throw createError({
        statusCode: 401,
        message: '請先登錄'
      })
    }

    await connectDB()

    const id = getRouterParam(event, 'id')
    const auth = event.context.auth
    const userId = auth.id
    const userRole = auth.role

    if (!id) {
      throw createError({
        statusCode: 400,
        message: '缺少詞條ID'
      })
    }

    let entry = await Entry.findOne({ id })
    if (!entry && isValidObjectId(id)) {
      entry = await Entry.findById(id)
    }

    if (!entry) {
      throw createError({
        statusCode: 404,
        message: '詞條不存在'
      })
    }

    assertNotFaanJyutEntry(entry)

    const isOwner = entry.createdBy === userId
    const canSubmit = isOwner || userRole === 'admin' || userRole === 'reviewer'

    if (!canSubmit || !canContributeToDialect(auth, entry.dialect?.name || '')) {
      throw createError({
        statusCode: 403,
        message: '無權提交此詞條'
      })
    }

    if (entry.status !== 'draft' && entry.status !== 'rejected') {
      throw createError({
        statusCode: 400,
        message: '只有草稿或被拒絕的詞條可以提交審核'
      })
    }

    if (!entry.headword?.display) {
      throw createError({
        statusCode: 400,
        message: '詞條文本不能為空'
      })
    }

    if (!entry.senses || entry.senses.length === 0 || !entry.senses[0]?.definition) {
      throw createError({
        statusCode: 400,
        message: '釋義不能為空'
      })
    }

    const beforeSnapshot = entry.toObject()

    // 顯式遞增 __v 以維護樂觀鎖版本一致性
    const updated = await Entry.findOneAndUpdate(
      { _id: entry._id, status: { $in: ['draft', 'rejected'] } },
      {
        $set: { status: 'pending_review', updatedBy: userId },
        $inc: { __v: 1 }
      },
      { returnDocument: 'after' }
    )
    if (!updated) {
      throw createError({
        statusCode: 409,
        message: '詞條狀態已變更，請重新整理'
      })
    }

    await EditHistory.create({
      entryId: updated._id.toString(),
      userId,
      beforeSnapshot,
      afterSnapshot: updated.toObject(),
      changedFields: ['status'],
      action: 'status_change',
      comment: '提交審核'
    })

    return {
      success: true,
      message: '詞條已提交審核',
      data: {
        id: updated.id,
        status: updated.status,
        version: entryVersion(updated)
      }
    }
  } catch (error: any) {
    console.error('Submit entry error:', error)
    if (error.statusCode) throw error
    throw createError({
      statusCode: 500,
      message: '提交審核失敗'
    })
  }
})
