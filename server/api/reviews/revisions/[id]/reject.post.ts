import { z } from 'zod'
import { formatZodErrorToMessage } from '../../../../utils/validation'
import { EntryRevision } from '../../../../utils/EntryRevision'
import { createNotificationSafely, getEntryNotificationRecipients } from '../../../../utils/Notification'

const RejectRevisionSchema = z.object({
  reason: z.string().trim().min(1, '請提供拒絕原因').max(500, '拒絕原因最多500個字符'),
  expectedUpdatedAt: z.string().optional()
})

export default defineEventHandler(async (event) => {
  try {
    if (!event.context.auth) {
      throw createError({ statusCode: 401, message: '請先登錄' })
    }
    const auth = event.context.auth
    if (auth.role !== 'reviewer' && auth.role !== 'admin') {
      throw createError({ statusCode: 403, message: '無權執行審核操作' })
    }

    await connectDB()

    const id = getRouterParam(event, 'id')
    if (!id || !/^[a-f\d]{24}$/i.test(id)) {
      throw createError({ statusCode: 400, message: '缺少修訂ID' })
    }

    const validated = RejectRevisionSchema.safeParse(await readBody(event))
    if (!validated.success) {
      throw createError({ statusCode: 400, message: formatZodErrorToMessage(validated.error) })
    }

    const revision = await EntryRevision.findById(id)
    if (!revision) {
      throw createError({ statusCode: 404, message: '修訂不存在' })
    }
    if (auth.role !== 'admin' && revision.submittedBy === auth.id) {
      throw createError({ statusCode: 403, message: '審核員不可審核自己提交的修訂' })
    }
    if (revision.status !== 'pending') {
      throw createError({ statusCode: 409, message: '此修訂已被其他審核員處理' })
    }
    if (validated.data.expectedUpdatedAt) {
      const expected = new Date(validated.data.expectedUpdatedAt)
      if (!revision.updatedAt || Number.isNaN(expected.getTime()) || revision.updatedAt.getTime() !== expected.getTime()) {
        throw createError({ statusCode: 409, message: '修訂內容已更新，請重新整理後再審核' })
      }
    }

    const now = new Date()
    const updatedRevision = await EntryRevision.findOneAndUpdate(
      {
        _id: id,
        status: 'pending',
        ...(revision.updatedAt ? { updatedAt: revision.updatedAt } : {})
      },
      {
        $set: {
          status: 'rejected',
          reviewedBy: auth.id,
          reviewedAt: now,
          reviewNotes: validated.data.reason
        }
      },
      { new: true }
    )
    if (!updatedRevision) {
      throw createError({ statusCode: 409, message: '此修訂已被其他審核員處理' })
    }

    const entry = await Entry.findOne({ id: updatedRevision.entryId }).lean()
    const headword = (entry as any)?.headword?.display
      || (updatedRevision.proposedData as any)?.headword?.display
      || ''
    const dialect = (entry as any)?.dialect?.name || ''

    const recipientSet = new Set<string>([
      ...(entry ? getEntryNotificationRecipients(entry as any, auth.id) : []),
      updatedRevision.submittedBy
    ].filter((uid): uid is string => !!uid && uid !== auth.id))
    await Promise.allSettled(
      [...recipientSet].map(userId =>
        createNotificationSafely({
          userId,
          type: 'review_rejected',
          title: '詞條修訂被拒絕',
          message: `您的詞條「${headword}」修訂被拒絕：${validated.data.reason}`,
          actionUrl: `/entries?search=${updatedRevision.entryId}`,
          metadata: {
            entryId: updatedRevision.entryId,
            headword,
            dialect,
            reviewNotes: validated.data.reason,
            reviewedBy: auth.id
          }
        })
      )
    )

    return {
      success: true,
      message: '修訂已拒絕',
      data: {
        id: updatedRevision._id.toString(),
        entryId: updatedRevision.entryId,
        status: updatedRevision.status
      }
    }
  } catch (error: any) {
    console.error('Reject revision error:', error)
    if (error.statusCode) throw error
    throw createError({ statusCode: 500, message: '審核操作失敗' })
  }
})
