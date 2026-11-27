import { z } from 'zod'
import { User } from '../../../utils/User'
import { connectDB } from '../../../utils/db'
import { assertValidObjectId } from '../../../utils/validation'
import { DIALECT_IDS } from '../../../../shared/dialects'

const DialectPermissionSchema = z.object({
  dialectName: z.string().trim().min(1),
  role: z.enum(['contributor', 'reviewer']).optional()
})

const BodySchema = z.object({
  dialectPermissions: z.array(DialectPermissionSchema).max(DIALECT_IDS.length)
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
        message: '無權修改用戶方言權限'
      })
    }

    await connectDB()

    const userId = assertValidObjectId(getRouterParam(event, 'id'), '用戶 ID')

    const body = (await readBody(event).catch(() => ({}))) ?? {}
    const validated = BodySchema.safeParse(body)

    if (!validated.success) {
      throw createError({
        statusCode: 400,
        message: '方言權限格式無效'
      })
    }

    const validDialectNames = new Set<string>(DIALECT_IDS)
    const dedupedMap = new Map<string, { dialectName: string; role?: 'contributor' | 'reviewer' }>()
    for (const perm of validated.data.dialectPermissions) {
      if (!validDialectNames.has(perm.dialectName)) {
        throw createError({
          statusCode: 400,
          message: `無效的方言: ${perm.dialectName}`
        })
      }
      dedupedMap.set(perm.dialectName, perm)
    }
    const dialectPermissions = Array.from(dedupedMap.values())

    const targetUser = await User.findById(userId)
    if (!targetUser) {
      throw createError({
        statusCode: 404,
        message: '用戶不存在'
      })
    }

    targetUser.dialectPermissions = dialectPermissions
    targetUser.initialSetupCompleted = true
    await targetUser.save()

    return {
      success: true,
      message: '方言權限更新成功',
      user: {
        id: targetUser._id.toString(),
        username: targetUser.username,
        dialectPermissions: targetUser.dialectPermissions
      }
    }
  } catch (error: any) {
    console.error('Update user dialect permissions error:', error)
    if (error.statusCode) throw error
    throw createError({
      statusCode: 500,
      message: '更新方言權限失敗'
    })
  }
})
