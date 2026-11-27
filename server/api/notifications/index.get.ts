/**
 * 獲取當前用戶的通知列表
 */
import { z } from 'zod'
import { Notification } from '../../utils/Notification'
import { connectDB } from '../../utils/db'
import { formatZodErrorToMessage, optionalBooleanQuery } from '../../utils/validation'

const QuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  perPage: z.coerce.number().int().min(1).max(100).default(20),
  unreadOnly: optionalBooleanQuery
})

export default defineEventHandler(async (event) => {
  if (!event.context.auth) {
    throw createError({
      statusCode: 401,
      message: '請先登錄'
    })
  }

  const userId = event.context.auth.id
  const validated = QuerySchema.safeParse(getQuery(event))
  if (!validated.success) {
    throw createError({
      statusCode: 400,
      message: formatZodErrorToMessage(validated.error)
    })
  }

  const { page, perPage, unreadOnly } = validated.data

  try {
    await connectDB()

    const filter: Record<string, unknown> = { userId }
    if (unreadOnly) {
      filter.isRead = false
    }

    const [notifications, total, unreadCount] = await Promise.all([
      Notification.find(filter)
        .sort({ createdAt: -1 })
        .skip((page - 1) * perPage)
        .limit(perPage)
        .lean(),
      Notification.countDocuments(filter),
      Notification.countDocuments({ userId, isRead: false })
    ])

    return {
      data: notifications,
      pagination: {
        page,
        perPage,
        total,
        totalPages: Math.ceil(total / perPage)
      },
      unreadCount
    }
  } catch (error: any) {
    console.error('[Notifications API]', error)
    if (error?.statusCode) throw error
    throw createError({
      statusCode: 500,
      message: '獲取通知失敗'
    })
  }
})
