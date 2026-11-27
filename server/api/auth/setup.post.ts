import { z } from 'zod'
import { DIALECT_IDS } from '../../../shared/dialects'
import { User } from '../../utils/User'
import { getActiveAuthUserById, toAuthUser } from '../../utils/auth'
import { formatZodErrorToMessage } from '../../utils/validation'

const VALID_DIALECTS: string[] = [...DIALECT_IDS]

const SetupSchema = z.object({
  dialects: z.array(
    z.string().trim().refine(val => VALID_DIALECTS.includes(val), {
      message: '請選擇有效的方言點'
    })
  )
    .min(1, '請至少選擇一個方言點')
    .max(20, '最多選擇20個方言點')
    .transform(arr => [...new Set(arr)]),
  nativeDialect: z.string().trim().max(50).refine(
    val => !val || VALID_DIALECTS.includes(val),
    { message: '請選擇有效的方言點' }
  ).optional()
})

/** OAuth 新用戶設定方言點 — 一次性原子初始設定 */
export default defineEventHandler(async (event) => {
  const session = await getUserSession(event)
  if (!session?.user?.id) {
    throw createError({ statusCode: 401, message: '請先登錄' })
  }

  const activeUser = await getActiveAuthUserById(session.user.id)
  if (!activeUser) {
    await clearUserSession(event)
    throw createError({ statusCode: 401, message: '帳戶已停用或不存在，請重新登錄' })
  }

  const body = (await readBody(event).catch(() => ({}))) ?? {}
  const parsed = SetupSchema.safeParse(body)
  if (!parsed.success) {
    return { success: false, error: formatZodErrorToMessage(parsed.error) }
  }

  await connectDB()
  const dialectPermissions = parsed.data.dialects.map(name => ({
    dialectName: name,
    role: 'contributor' as const
  }))

  const updates: Record<string, unknown> = {
    dialectPermissions,
    initialSetupCompleted: true
  }
  if (parsed.data.nativeDialect) {
    updates.nativeDialect = parsed.data.nativeDialect
  }

  // 原子條件更新：僅限尚未完成初始設定的活躍用戶，避免並發覆寫與撤權後自授
  const doc = await User.findOneAndUpdate(
    { _id: session.user.id, isActive: true, initialSetupCompleted: false },
    { $set: updates },
    { returnDocument: 'after', runValidators: true }
  ).lean()

  if (!doc) {
    return { success: false, error: '您已完成初始設定，如需調整方言權限請聯絡管理員' }
  }

  const sessionUser = toAuthUser(doc)

  await setUserSession(event, {
    user: sessionUser,
    loggedInAt: (session as { loggedInAt?: number }).loggedInAt ?? Date.now()
  })

  return { success: true, data: { user: sessionUser } }
})
