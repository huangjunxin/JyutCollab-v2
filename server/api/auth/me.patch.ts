import { z } from 'zod'
import { Entry } from '../../utils/Entry'
import { User } from '../../utils/User'
import { getActiveAuthUserById, toAuthUser } from '../../utils/auth'
import { VALID_DIALECTS } from '../../utils/dialects'
import { formatZodErrorToMessage, isSafeHttpUrl } from '../../utils/validation'

const UpdateProfileSchema = z.object({
  displayName: z.string().trim().max(100, '顯示名稱最多100個字符').optional(),
  location: z.string().trim().max(100, '所在地最多100個字符').optional(),
  nativeDialect: z.string().trim().max(50).refine(
    val => val === '' || VALID_DIALECTS.includes(val),
    { message: '請選擇有效的母語方言' }
  ).optional(),
  bio: z.string().trim().max(500, '簡介最多500個字符').optional(),
  avatarUrl: z.union([
    z.literal(''),
    z.string().trim().max(500, '頭像網址過長').refine(isSafeHttpUrl, {
      message: '請輸入有效的 HTTPS 頭像網址'
    })
  ]).optional()
}).strict()

const PROFILE_FIELD_LABELS: Record<string, string> = {
  displayName: '顯示名稱',
  location: '所在地',
  nativeDialect: '母語方言',
  bio: '簡介',
  avatarUrl: '頭像網址'
}

export default defineEventHandler(async (event) => {
  const session = await getUserSession(event)
  if (!session?.user?.id) {
    throw createError({
      statusCode: 401,
      message: '請先登錄'
    })
  }

  const activeUser = await getActiveAuthUserById(session.user.id)
  if (!activeUser) {
    await clearUserSession(event)
    throw createError({
      statusCode: 401,
      message: '帳戶已停用或不存在，請重新登錄'
    })
  }

  const body = (await readBody(event).catch(() => ({}))) ?? {}
  const parsed = UpdateProfileSchema.safeParse(body)
  if (!parsed.success) {
    const errorText = formatZodErrorToMessage(parsed.error, PROFILE_FIELD_LABELS)
    return {
      success: false,
      error: errorText
    }
  }

  const updates = parsed.data
  const setFields: Record<string, unknown> = {}
  const unsetFields: Record<string, 1> = {}

  for (const key of ['displayName', 'location', 'nativeDialect', 'bio', 'avatarUrl'] as const) {
    const val = updates[key]
    if (val === undefined) continue
    if (val === '') {
      unsetFields[key] = 1
    } else {
      setFields[key] = val
    }
  }

  const mongoUpdate: Record<string, unknown> = {}
  if (Object.keys(setFields).length > 0) mongoUpdate.$set = setFields
  if (Object.keys(unsetFields).length > 0) mongoUpdate.$unset = unsetFields

  await connectDB()
  const doc = Object.keys(mongoUpdate).length > 0
    ? await User.findByIdAndUpdate(
        session.user.id,
        mongoUpdate,
        { returnDocument: 'after', runValidators: true }
      ).lean()
    : await User.findById(session.user.id).lean()

  if (!doc) {
    throw createError({
      statusCode: 404,
      message: '用戶不存在'
    })
  }

  // 更新 session，使前端 useUserSession().user 立即反映最新資料（含已清除的 avatarUrl）
  const sessionUser = toAuthUser(doc)
  await setUserSession(event, {
    user: sessionUser,
    loggedInAt: (session as { loggedInAt?: number }).loggedInAt ?? Date.now()
  })

  const userId = session.user.id
  const [contributionCount, reviewCount] = await Promise.all([
    Entry.countDocuments({ createdBy: userId }),
    Entry.countDocuments({ reviewedBy: userId })
  ])

  return {
    success: true,
    data: {
      id: doc._id.toString(),
      email: doc.email,
      username: doc.username,
      displayName: doc.displayName,
      avatarUrl: doc.avatarUrl,
      location: doc.location,
      nativeDialect: doc.nativeDialect,
      role: doc.role,
      bio: doc.bio,
      dialectPermissions: sessionUser.dialectPermissions,
      hasGoogle: !!doc.googleId,
      contributionCount,
      reviewCount,
      updatedAt: doc.updatedAt
    }
  }
})
