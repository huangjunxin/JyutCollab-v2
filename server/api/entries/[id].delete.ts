import { canContributeToDialect } from '../../utils/auth'
import { deleteImage } from '../../utils/cloudinary'
import { isValidObjectId } from '../../utils/validation'
import { assertNotFaanJyutEntry } from '../../utils/faanjyut/intercept'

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
    if (!id) {
      throw createError({
        statusCode: 400,
        message: '缺少詞條ID'
      })
    }

    let existingEntry = await Entry.findOne({ id })
    if (!existingEntry && isValidObjectId(id)) {
      existingEntry = await Entry.findById(id)
    }
    if (!existingEntry) {
      throw createError({
        statusCode: 404,
        message: '詞條不存在'
      })
    }

    assertNotFaanJyutEntry(existingEntry)

    const auth = event.context.auth
    const userId = auth.id
    const isAdmin = auth.role === 'admin'
    const isOwner = existingEntry.createdBy === userId

    if (!isAdmin) {
      if (!isOwner) {
        throw createError({
          statusCode: 403,
          message: '無權刪除此詞條'
        })
      }
      if (existingEntry.status !== 'draft' && existingEntry.status !== 'rejected') {
        throw createError({
          statusCode: 403,
          message: '僅可刪除草稿或已拒絕狀態的本人詞條'
        })
      }
      if (!canContributeToDialect(auth, existingEntry.dialect?.name || '')) {
        throw createError({
          statusCode: 403,
          message: '你沒有權限刪除此方言的詞條'
        })
      }
    }

    const snapshot = existingEntry.toObject()
    const deletedCustomId = existingEntry.id
    const senseImages = Array.isArray(snapshot.senses)
      ? [...new Set(snapshot.senses.flatMap((s: any) => (Array.isArray(s.images) ? s.images.filter(Boolean) : [])))]
      : []

    await EditHistory.create({
      entryId: existingEntry._id.toString(),
      userId,
      beforeSnapshot: snapshot,
      afterSnapshot: {},
      changedFields: [],
      action: 'delete'
    })

    await existingEntry.deleteOne()

    // 清理其他詞條 morphemeRefs 指向已刪詞條的 targetEntryId（保留 char/jyutping/note）
    if (deletedCustomId) {
      await Entry.updateMany(
        { 'morphemeRefs.targetEntryId': deletedCustomId } as any,
        { $unset: { 'morphemeRefs.$[elem].targetEntryId': '' } } as any,
        { arrayFilters: [{ 'elem.targetEntryId': deletedCustomId }] } as any
      )
    }

    // 異步清理不再被任何詞條引用的 Cloudinary 圖片
    if (senseImages.length > 0) {
      void (async () => {
        for (const publicId of senseImages) {
          const stillReferenced = await Entry.exists({ 'senses.images': publicId })
          if (!stillReferenced) {
            await deleteImage(publicId)
          }
        }
      })().catch(err => console.error('[Entry Delete] Orphan image cleanup failed:', err))
    }

    return {
      success: true,
      message: '詞條已刪除'
    }
  } catch (error: any) {
    console.error('Delete entry error:', error)
    if (error.statusCode) throw error
    throw createError({
      statusCode: 500,
      message: '刪除詞條失敗'
    })
  }
})
