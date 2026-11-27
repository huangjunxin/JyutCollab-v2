import { clearAllCache } from '~/composables/useDataCache'
import type { AuthUser, RegisterData } from '~/types/auth'

export type RegisterPayload = RegisterData

/** 僅允許站內單斜槓相對路徑，防止開放重定向與陣列參數異常 */
export function resolveSafeRedirect(raw: unknown, fallback = '/entries'): string {
  const value = Array.isArray(raw) ? raw[0] : raw
  if (typeof value !== 'string') return fallback
  const trimmed = value.trim()
  if (!trimmed.startsWith('/') || trimmed.startsWith('//') || /[\\\x00-\x1f\x7f]/.test(trimmed)) {
    return fallback
  }
  return trimmed
}

/** 個人資料更新後暫存的 user（含 dialectPermissions），供詞條頁等即時使用，登出時清空 */
export function useProfileUpdatedUser() {
  return useState<{ id: string; dialectPermissions: Array<{ dialectName: string; role?: string }> } | null>(
    'profileUpdatedUser',
    () => null
  )
}

export const useAuth = () => {
  const { user, session, loggedIn, ready, fetch: fetchSession, clear: clearSession } = useUserSession()
  const profileUpdatedUser = useProfileUpdatedUser()
  const router = useRouter()
  const getRoute = () => useRoute()
  const requestFetch = useRequestFetch()

  /** 拉取當前 session（僅在尚未就緒時發起請求，避免路由切換重複拉取） */
  const initAuth = async () => {
    if (!ready.value) {
      await fetchSession()
    }
  }

  /** 從 DB 刷新當前用戶資料（含 dialectPermissions），避免 session snapshot 過期 */
  const refreshUser = async () => {
    try {
      const res = await requestFetch<{ success: boolean; data: AuthUser }>('/api/auth/me')
      if (res.success && res.data && session.value) {
        session.value = { ...session.value, user: res.data }
        profileUpdatedUser.value = { id: res.data.id, dialectPermissions: res.data.dialectPermissions ?? [] }
        return res.data
      }
    } catch (e: any) {
      const status = e?.statusCode ?? e?.response?.status
      if (status === 401) {
        profileUpdatedUser.value = null
        await clearSession()
      }
    }
    return null
  }

  const login = async (email: string, password: string, turnstileToken?: string) => {
    const redirect = resolveSafeRedirect(getRoute().query.redirect)
    try {
      const res = await $fetch<{ success: boolean; data?: { user: AuthUser }; error?: string }>('/api/auth/login', {
        method: 'POST',
        body: { email, password, turnstileToken }
      })
      if (res.success && res.data?.user.id) {
        await fetchSession()
        if (user.value?.id !== res.data.user.id) {
          return { success: false, error: '未能建立登入工作階段，請確認瀏覽器允許本站使用 Cookie 後再試。' }
        }
        window.location.replace(router.resolve(redirect).href)
        return { success: true }
      }
      const errMsg = (res as any).error ?? (res as any).data?.error ?? '登錄失敗'
      return { success: false, error: errMsg }
    } catch (e: any) {
      return { success: false, error: e.data?.error ?? e.data?.message ?? e.message ?? '登錄失敗' }
    }
  }

  const register = async (data: RegisterPayload) => {
    try {
      const res = await $fetch<{ success: boolean; data?: { user: AuthUser }; error?: string }>('/api/auth/register', {
        method: 'POST',
        body: { ...data, turnstileToken: data.turnstileToken }
      })
      if (res.success) {
        clearAllCache()
        await fetchSession()
        await router.push('/entries')
        return { success: true }
      }
      const errMsg = (res as any).error ?? (res as any).data?.error ?? '註冊失敗'
      return { success: false, error: errMsg }
    } catch (e: any) {
      const msg = e.data?.error ?? e.data?.message ?? e.message ?? '註冊失敗'
      if (process.dev) console.warn('[註冊] 請求異常:', e.data ?? e.message)
      return { success: false, error: msg }
    }
  }

  const logout = async () => {
    try {
      await $fetch('/api/auth/logout', { method: 'POST' })
    } catch (_) {
      // 確保即使接口報錯也繼續清空本地並跳轉
    }
    profileUpdatedUser.value = null
    clearAllCache()
    await clearSession()
    await router.push('/login')
  }

  const requireAuth = async () => {
    await initAuth()
    if (!loggedIn.value) {
      const route = getRoute()
      await router.push(`/login?redirect=${encodeURIComponent(route.fullPath)}`)
      return false
    }
    return true
  }

  const requireRole = async (role: 'reviewer' | 'admin') => {
    const ok = await requireAuth()
    if (!ok) return false
    const u = user.value
    if (role === 'admin' && u?.role !== 'admin') {
      await router.push('/entries')
      return false
    }
    if (role === 'reviewer' && !canReview.value) {
      await router.push('/entries')
      return false
    }
    return true
  }

  const canReview = computed(() => {
    const u = user.value
    if (!u) return false
    if (u.role === 'reviewer' || u.role === 'admin') return true
    return Boolean(u.dialectPermissions?.some(p => p.role === 'reviewer'))
  })

  return {
    user,
    ready,
    isAuthenticated: loggedIn,
    isAdmin: computed(() => user.value?.role === 'admin'),
    isReviewer: computed(() => user.value?.role === 'reviewer' || user.value?.role === 'admin'),
    canReview,
    loading: computed(() => false),
    initialized: computed(() => true),
    initAuth,
    refreshUser,
    login,
    register,
    logout,
    requireAuth,
    requireRole
  }
}
