import { setCookie } from 'h3'
import { getActiveAuthUserById } from '../../../utils/auth'

/**
 * 寫入短時效 HttpOnly 意圖 cookie，確保 /auth/google 連結流程由用戶在個人資料頁顯式發起。
 */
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

  setCookie(event, 'jc_google_link_intent', activeUser.id, {
    httpOnly: true,
    sameSite: 'lax',
    secure: !process.dev,
    path: '/auth/google',
    maxAge: 300
  })

  return { success: true }
})
