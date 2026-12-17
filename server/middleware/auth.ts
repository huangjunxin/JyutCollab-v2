import { sheetAccess } from '../utils/faanjyut/access'
import type { SheetAccess } from '../../shared/faanjyut-access'
import type { AuthUser } from '../../shared/types/auth'
import { getActiveAuthUserById } from '../utils/auth'

const RESERVED_ENTRY_SUBPATHS = new Set([
  'check-duplicate',
  'contributors',
  'search-morphemes'
])

export default defineEventHandler(async (event) => {
  const path = getRequestURL(event).pathname
  const method = event.method

  // Public routes - no auth needed
  if (!path.startsWith('/api/')) {
    return
  }

  // nuxt-auth-utils session endpoint - do not touch
  if (path.startsWith('/api/_auth/')) {
    return
  }

  // Nuxt 內部資源（如 @nuxt/icon 的圖標清單）不需登錄
  if (path.startsWith('/api/_nuxt')) {
    return
  }

  // Our auth routes (login, register, logout, me, setup) - handle inside handlers
  if (path.startsWith('/api/auth/')) {
    return
  }

  // GET /api/entries (list) - public
  if (path === '/api/entries' && method === 'GET') {
    return
  }

  // GET /api/entries/:id - public for viewing (excluding reserved authenticated subpaths)
  if (method === 'GET') {
    const entryMatch = path.match(/^\/api\/entries\/([^/]+)$/)
    if (entryMatch && entryMatch[1] && !RESERVED_ENTRY_SUBPATHS.has(entryMatch[1])) {
      return
    }
  }

  // GET /api/views/:id - public for shared view resolution
  if (path.match(/^\/api\/views\/[^/]+$/) && method === 'GET') {
    return
  }

  // GET /api/stats - public for sidebar counts
  if (path === '/api/stats' && method === 'GET') {
    return
  }

  // All other API routes need authentication (session from nuxt-auth-utils)
  const session = await getUserSession(event)
  if (!session?.user?.id) {
    throw createError({
      statusCode: 401,
      message: '請先登錄'
    })
  }

  const freshUser = await getActiveAuthUserById(session.user.id)
  if (!freshUser) {
    await clearUserSession(event)
    throw createError({
      statusCode: 401,
      message: '帳戶已停用或不存在，請重新登錄'
    })
  }

  event.context.auth = path.startsWith('/api/faanjyut/')
    ? { ...freshUser, faanjyut: await sheetAccess(freshUser) }
    : freshUser
})

// Extend event context types（session.user 與 toAuthUser 一致，含 dialectPermissions）
declare module 'h3' {
  interface H3EventContext {
    auth?: AuthUser & { faanjyut?: SheetAccess }
  }
}
