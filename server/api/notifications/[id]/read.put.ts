/**
 * 標記通知為已讀
 */
import { Notification } from '../../../utils/Notification'
import { connectDB } from '../../../utils/db'

export default defineEventHandler(async (event) => {
  if (!event.context.auth) {
    throw createError({
      statusCode: 401,
      message: '請先登錄'
    })
  }

  const userId = event.context.auth.id
  const notificationId = getRouterParam(event, 'id')

  if (!notificationId) {
    throw createError({
      statusCode: 400,
      message: '缺少通知ID'
    })
  }

  try {
    await connectDB()

    const notification = await Notification.findOneAndUpdate(
      { id: notificationId, userId },
      { isRead: true },
      { returnDocument: 'after' }
    )

    if (!notification) {
      throw createError({
        statusCode: 404,
        message: '通知不存在或無權訪問'
      })
    }

    const unreadCount = await Notification.countDocuments({ userId, isRead: false })

    return {
      success: true,
      notification,
      unreadCount
    }
  } catch (error: any) {
    console.error('[Notification Read API]', error)
    if (error?.statusCode) throw error
    throw createError({
      statusCode: 500,
      message: '標記已讀失敗'
    })
  }
})
