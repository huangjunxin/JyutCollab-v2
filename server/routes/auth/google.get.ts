/**
 * Google OAuth 路由 — 處理「登錄」與「連結帳號」兩種場景：
 * - 連結流程必須先經由 POST /api/auth/me/link-google-intent 寫入一次性 HttpOnly 意圖 cookie，
 *   且與當前活躍 session 用戶相符，防止 Login/Link Confusion 及停用帳號綁定。
 * - 無 session → 登錄流程（googleLoginUser）
 */
import { deleteCookie, getCookie } from 'h3'
import { getActiveAuthUserById, googleLoginUser, linkGoogleToUser } from '../../utils/auth'

const LINK_INTENT_COOKIE = 'jc_google_link_intent'

export default defineOAuthGoogleEventHandler({
  async onSuccess(event, { user }) {
    const googleUser = {
      sub: user.sub,
      email: user.email,
      email_verified: user.email_verified,
      name: user.name,
      given_name: user.given_name,
      family_name: user.family_name,
      picture: user.picture,
      locale: user.locale
    }

    const linkIntentUserId = getCookie(event, LINK_INTENT_COOKIE)
    if (linkIntentUserId) {
      deleteCookie(event, LINK_INTENT_COOKIE, { path: '/auth/google' })
    }

    const session = await getUserSession(event)
    if (session?.user?.id) {
      const activeUser = await getActiveAuthUserById(session.user.id)
      if (!activeUser) {
        await clearUserSession(event)
        return sendRedirect(event, '/login?error=google_account_disabled')
      }

      if (!linkIntentUserId || linkIntentUserId !== activeUser.id) {
        return sendRedirect(
          event,
          `/profile?google_link_error=${encodeURIComponent('請從個人資料頁發起 Google 帳號連結')}`
        )
      }

      const result = await linkGoogleToUser(activeUser.id, googleUser)
      if (!result.success) {
        return sendRedirect(event, `/profile?google_link_error=${encodeURIComponent(result.error!)}`)
      }

      if (result.user) {
        await setUserSession(event, {
          user: result.user,
          loggedInAt: (session as { loggedInAt?: number }).loggedInAt ?? Date.now()
        })
      }

      return sendRedirect(event, '/profile?google_linked=1')
    }

    // 登錄流程
    const result = await googleLoginUser(googleUser)

    if (result.error || !result.user) {
      console.error('[Google OAuth] 登錄失敗:', result.error)
      return sendRedirect(event, `/login?error=${result.errorCode || 'google_auth_failed'}`)
    }

    await setUserSession(event, {
      user: result.user,
      loggedInAt: Date.now()
    })

    if (result.isNew) {
      return sendRedirect(event, '/setup')
    }
    const redirectPath = result.merged ? '/entries?google_merged=1' : '/entries'
    return sendRedirect(event, redirectPath)
  },

  onError(event, error) {
    console.error('[Google OAuth] 錯誤:', error)
    return sendRedirect(event, '/login?error=google_auth_failed')
  }
})
