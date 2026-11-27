import { z } from 'zod'
import { User } from '../../../utils/User'
import { connectDB } from '../../../utils/db'
import { assertValidObjectId } from '../../../utils/validation'
import { withAdminTransaction } from '../../../utils/admin-transaction'

const BodySchema = z.object({
  role: z.enum(['contributor', 'reviewer', 'admin'])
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
        message: '無權修改用戶角色'
      })
    }

    await connectDB()

    const userId = assertValidObjectId(getRouterParam(event, 'id'), '用戶 ID')

    const body = (await readBody(event).catch(() => ({}))) ?? {}
    const validated = BodySchema.safeParse(body)

    if (!validated.success) {
      throw createError({
        statusCode: 400,
        message: '角色值無效'
      })
    }

    const { role: newRole } = validated.data

    const targetUser = await withAdminTransaction(async (session) => {
      const targetUser = await User.findById(userId).session(session)
      if (!targetUser) {
        throw createError({
          statusCode: 404,
          message: '用戶不存在'
        })
      }

      if (targetUser._id.toString() === currentUser.id) {
        throw createError({
          statusCode: 400,
          message: '不能修改自己的角色'
        })
      }

      const isDemotingActiveAdmin = targetUser.role === 'admin' && targetUser.isActive && newRole !== 'admin'
      if (isDemotingActiveAdmin) {
        const adminCount = await User.countDocuments({ role: 'admin', isActive: true }).session(session)
        if (adminCount <= 1) {
          throw createError({
            statusCode: 400,
            message: '不能降級最後一位管理員'
          })
        }
      }

      targetUser.role = newRole
      await targetUser.save({ session })
      return targetUser
    })

    return {
      success: true,
      message: '角色更新成功',
      user: {
        id: targetUser._id.toString(),
        username: targetUser.username,
        role: targetUser.role
      }
    }
  } catch (error: any) {
    console.error('Update user role error:', error)
    if (error.statusCode) throw error
    throw createError({
      statusCode: 500,
      message: '更新用戶角色失敗'
    })
  }
})
