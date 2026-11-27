import { z } from 'zod'
import { User } from '../../../utils/User'
import { connectDB } from '../../../utils/db'
import { assertValidObjectId } from '../../../utils/validation'

const BodySchema = z.object({
  isActive: z.boolean()
})

export default defineEventHandler(async (event) => {
  try {
    if (!event.context.auth) {
      throw createError({
        statusCode: 401,
        message: '請先登錄'
      })
    }

    const currentUser = event.context.auth
    if (currentUser.role !== 'admin') {
      throw createError({
        statusCode: 403,
        message: '無權修改用戶狀態'
      })
    }

    await connectDB()

    const userId = assertValidObjectId(getRouterParam(event, 'id'), '用戶 ID')

    const body = (await readBody(event).catch(() => ({}))) ?? {}
    const validated = BodySchema.safeParse(body)

    if (!validated.success) {
      throw createError({
        statusCode: 400,
        message: '狀態值無效'
      })
    }

    const { isActive: newIsActive } = validated.data

    const targetUser = await User.findById(userId)
    if (!targetUser) {
      throw createError({
        statusCode: 404,
        message: '用戶不存在'
      })
    }

    if (targetUser._id.toString() === currentUser.id && !newIsActive) {
      throw createError({
        statusCode: 400,
        message: '不能停用自己的賬戶'
      })
    }

    const isDeactivatingActiveAdmin = targetUser.role === 'admin' && !newIsActive && targetUser.isActive
    if (isDeactivatingActiveAdmin) {
      const activeAdminCount = await User.countDocuments({ role: 'admin', isActive: true })
      if (activeAdminCount <= 1) {
        throw createError({
          statusCode: 400,
          message: '不能停用最後一位活躍管理員'
        })
      }
    }

    const previousIsActive = targetUser.isActive
    targetUser.isActive = newIsActive
    await targetUser.save()

    // 並發二次校驗：若同時停用導致活躍管理員歸零，立即回滾並返回 409
    if (isDeactivatingActiveAdmin) {
      const remainingAdmins = await User.countDocuments({ role: 'admin', isActive: true })
      if (remainingAdmins < 1) {
        targetUser.isActive = previousIsActive
        await targetUser.save()
        throw createError({
          statusCode: 409,
          message: '不能停用最後一位活躍管理員，請重新整理後再試'
        })
      }
    }

    return {
      success: true,
      message: newIsActive ? '用戶已啟用' : '用戶已停用',
      user: {
        id: targetUser._id.toString(),
        username: targetUser.username,
        isActive: targetUser.isActive
      }
    }
  } catch (error: any) {
    console.error('Toggle user active error:', error)
    if (error.statusCode) throw error
    throw createError({
      statusCode: 500,
      message: '更新用戶狀態失敗'
    })
  }
})
