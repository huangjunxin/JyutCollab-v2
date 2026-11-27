import { z } from 'zod'
import type { EditHistory as EditHistoryType, PaginatedResponse } from '../../../shared/history'
import { formatZodErrorToMessage, isValidObjectId } from '../../utils/validation'

const QuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  perPage: z.coerce.number().int().min(1).max(100).default(20)
})

export default defineEventHandler(async (event): Promise<PaginatedResponse<EditHistoryType>> => {
  try {
    if (!event.context.auth) {
      throw createError({
        statusCode: 401,
        message: '請先登錄'
      })
    }

    await connectDB()

    const entryIdParam = getRouterParam(event, 'entryId')
    if (!entryIdParam) {
      throw createError({
        statusCode: 400,
        message: '缺少詞條ID'
      })
    }

    const validated = QuerySchema.safeParse(getQuery(event))
    if (!validated.success) {
      throw createError({
        statusCode: 400,
        message: formatZodErrorToMessage(validated.error)
      })
    }

    const { page, perPage } = validated.data
    const userRole = event.context.auth.role
    const userId = event.context.auth.id

    let entry = await Entry.findOne({ id: entryIdParam })
    if (!entry && isValidObjectId(entryIdParam)) {
      entry = await Entry.findById(entryIdParam)
    }
    if (!entry) {
      throw createError({
        statusCode: 404,
        message: '詞條不存在'
      })
    }

    const filter: Record<string, unknown> = {
      entryId: entry._id.toString()
    }

    if (userRole === 'contributor') {
      if (entry.createdBy !== userId) {
        throw createError({
          statusCode: 403,
          message: '無權查看此詞條的編輯歷史'
        })
      }
      filter.userId = userId
    }

    const skip = (page - 1) * perPage
    const [histories, total] = await Promise.all([
      EditHistory.find(filter)
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(perPage)
        .lean(),
      EditHistory.countDocuments(filter)
    ])

    const data = histories.map(h => ({
      id: h._id.toString(),
      entryId: h.entryId,
      userId: h.userId,
      beforeSnapshot: h.beforeSnapshot,
      afterSnapshot: h.afterSnapshot,
      changedFields: h.changedFields,
      action: h.action,
      comment: h.comment,
      createdAt: h.createdAt.toISOString(),
      isReverted: h.isReverted || false,
      revertedAt: h.revertedAt?.toISOString(),
      revertedBy: h.revertedBy
    }))

    return {
      data,
      total,
      page,
      perPage,
      totalPages: Math.ceil(total / perPage)
    }
  } catch (error: any) {
    console.error('Get histories error:', error)
    if (error.statusCode) throw error
    throw createError({
      statusCode: 500,
      message: '獲取歷史記錄失敗'
    })
  }
})
