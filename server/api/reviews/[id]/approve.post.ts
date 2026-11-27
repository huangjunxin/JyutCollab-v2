import { z } from 'zod'
import { canReviewDialect } from '../../../utils/auth'
import { ENTRY_VERSION_CONFLICT_MESSAGE, entryVersion } from '../../../utils/entry-version'
import { formatZodErrorToMessage, isValidObjectId } from '../../../utils/validation'
import { createNotificationSafely, getEntryNotificationRecipients } from '../../../utils/Notification'
import { assertNotFaanJyutEntry } from '../../../utils/faanjyut/intercept'

const ApproveSchema = z.object({
  notes: z.string().trim().max(500, '審核備註最多500個字符').optional(),
  baseVersion: z.number().int().min(0).optional()
})

export default defineEventHandler(async (event) => {
  try {
    if (!event.context.auth) {
      throw createError({
        statusCode: 401,
        message: '請先登錄'
      })
    }

    const user = event.context.auth

    await connectDB()

    const id = getRouterParam(event, 'id')
    if (!id) {
      throw createError({
        statusCode: 400,
        message: '缺少詞條ID'
      })
    }

    const body = (await readBody(event).catch(() => ({}))) ?? {}
    const validated = ApproveSchema.safeParse(body)
    if (!validated.success) {
      throw createError({
        statusCode: 400,
        message: formatZodErrorToMessage(validated.error)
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

    if (!canReviewDialect(user, entry.dialect?.name || '')) {
      throw createError({
        statusCode: 403,
        message: '無權審核此方言詞條'
      })
    }

    // 雙人複核控制：非管理員審核員不可審批本人建立的詞條
    if (user.role !== 'admin' && entry.createdBy === user.id) {
      throw createError({
        statusCode: 403,
        message: '審核員不可審批自己建立的詞條'
      })
    }

    if (entry.status !== 'pending_review') {
      throw createError({
        statusCode: 400,
        message: '該詞條已被審核或狀態已變更'
      })
    }

    const { notes, baseVersion } = validated.data
    if (baseVersion !== undefined && entryVersion(entry) !== baseVersion) {
      throw createError({
        statusCode: 409,
        message: ENTRY_VERSION_CONFLICT_MESSAGE
      })
    }

    const beforeSnapshot = entry.toObject()

    const updateFilter: Record<string, any> = {
      _id: entry._id,
      status: 'pending_review'
    }
    if (baseVersion !== undefined) {
      updateFilter.__v = baseVersion
    }

    const updatedEntry = await Entry.findOneAndUpdate(
      updateFilter,
      {
        $set: {
          status: 'approved',
          reviewedBy: user.id,
          reviewedAt: new Date(),
          ...(notes ? { reviewNotes: notes } : {})
        },
        $inc: { __v: 1 }
      },
      { returnDocument: 'after' }
    )

    if (!updatedEntry) {
      throw createError({
        statusCode: 409,
        message: baseVersion !== undefined ? ENTRY_VERSION_CONFLICT_MESSAGE : '該詞條已被其他審核員處理'
      })
    }

    await EditHistory.create({
      entryId: updatedEntry._id.toString(),
      userId: user.id,
      beforeSnapshot,
      afterSnapshot: updatedEntry.toObject(),
      changedFields: ['status', 'reviewedBy', 'reviewedAt'],
      action: 'status_change',
      comment: '審核通過'
    })

    const recipients = getEntryNotificationRecipients(updatedEntry.toObject(), user.id)
    const entryHeadword = updatedEntry.headword?.display || ''
    const entryDialect = updatedEntry.dialect?.name || ''
    await Promise.allSettled(
      recipients.map(userId =>
        createNotificationSafely({
          userId,
          type: 'review_approved',
          title: '詞條已通過審核',
          message: `您的詞條「${entryHeadword}」已通過審核並發佈`,
          actionUrl: `/entries?search=${updatedEntry.id}`,
          metadata: { entryId: updatedEntry.id, headword: entryHeadword, dialect: entryDialect }
        })
      )
    )

    return {
      success: true,
      message: '詞條已通過審核',
      data: {
        id: updatedEntry.id,
        status: updatedEntry.status,
        version: entryVersion(updatedEntry)
      }
    }
  } catch (error: any) {
    console.error('Approve entry error:', error)
    if (error.statusCode) throw error
    throw createError({
      statusCode: 500,
      message: '審核操作失敗'
    })
  }
})
