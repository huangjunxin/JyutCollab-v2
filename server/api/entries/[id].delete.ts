import mongoose from 'mongoose'
import { canContributeToDialect } from '../../utils/auth'
import { removeEntry } from '../../utils/remove-entry'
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

    const auth = event.context.auth
    return await mongoose.connection.transaction(async (session) => {
      let existingEntry = await Entry.findOne({ id }).session(session)
      if (!existingEntry && isValidObjectId(id)) {
        existingEntry = await Entry.findById(id).session(session)
      }
      if (!existingEntry) {
        throw createError({
          statusCode: 404,
          message: '詞條不存在'
        })
      }

      assertNotFaanJyutEntry(existingEntry)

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

      await new EditHistory({
        entryId: existingEntry._id.toString(),
        userId,
        beforeSnapshot: existingEntry.toObject(),
        afterSnapshot: {},
        changedFields: [],
        action: 'delete'
      }).save({ session })
      await removeEntry(existingEntry, session)

      return {
        success: true,
        message: '詞條已刪除'
      }
    })
  } catch (error: any) {
    console.error('Delete entry error:', error)
    if (error.statusCode) throw error
    throw createError({
      statusCode: 500,
      message: '刪除詞條失敗'
    })
  }
})
