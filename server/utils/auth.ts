import bcrypt from 'bcrypt'
import type { AuthUser, RegisterData } from './types'
import { User, type IUser } from './User'
import { connectDB } from './db'

const SALT_ROUNDS = 12

export interface LoginData {
  email: string
  password: string
}

// Password utilities (bcrypt; named to avoid conflict with nuxt-auth-utils's hashPassword/verifyPassword)
async function bcryptHash(password: string): Promise<string> {
  return bcrypt.hash(password, SALT_ROUNDS)
}

async function bcryptVerify(password: string, hash: string): Promise<boolean> {
  return bcrypt.compare(password, hash)
}

// User registration
export async function registerUser(data: RegisterData): Promise<{ user?: AuthUser; error?: string }> {
  try {
    await connectDB()

    const normalizedEmail = data.email.toLowerCase()
    const existingUser = await User.findOne({
      $or: [{ email: normalizedEmail }, { username: data.username }]
    }).select('_id').lean()

    if (existingUser) {
      return { error: '郵箱或用戶名已被使用，請直接登錄或更換資料' }
    }

    const passwordHash = await bcryptHash(data.password)

    // 根據用戶選擇的方言自動分配貢獻者權限（去重）
    const rawDialects = data.dialects && data.dialects.length > 0
      ? data.dialects
      : (data.dialect ? [data.dialect] : [])
    const dialects = [...new Set(rawDialects)]
    const dialectPermissions = dialects.map(name => ({
      dialectName: name,
      role: 'contributor' as const
    }))

    const newUser = await User.create({
      email: normalizedEmail,
      emailVerified: false,
      initialSetupCompleted: true,
      username: data.username,
      passwordHash,
      displayName: data.displayName || data.username,
      location: data.location || '',
      nativeDialect: data.nativeDialect || dialects[0] || '',
      role: 'contributor',
      dialectPermissions,
      contributionCount: 0,
      reviewCount: 0,
      isActive: true
    })

    return {
      user: toAuthUser(newUser)
    }
  } catch (err: any) {
    if (err?.code === 11000) {
      return { error: '郵箱或用戶名已被使用，請直接登錄或更換資料' }
    }
    console.error('Registration error:', err)
    return { error: '註冊失敗，請稍後重試' }
  }
}

// User login
export async function loginUser(data: LoginData): Promise<{ user?: AuthUser; error?: string }> {
  try {
    await connectDB()

    const user = await User.findOne({
      email: data.email.toLowerCase()
    })

    if (!user || !user.passwordHash) {
      return { error: '郵箱或密碼錯誤' }
    }

    const isValid = await bcryptVerify(data.password, user.passwordHash)
    if (!isValid) {
      return { error: '郵箱或密碼錯誤' }
    }

    if (!user.isActive) {
      return { error: '此帳號已被停用，請聯絡管理員' }
    }

    return {
      user: toAuthUser(user)
    }
  } catch (err) {
    console.error('Login error:', err)
    return { error: '登錄時發生錯誤' }
  }
}

/**
 * Google OAuth user data from Google's userinfo endpoint
 */
export interface GoogleUserInfo {
  sub: string
  email: string
  email_verified: boolean
  name: string
  given_name?: string
  family_name?: string
  picture?: string
  locale?: string
}

/**
 * Google OAuth login:
 * 1. googleId match → verify isActive, direct login
 * 2. email match → only auto-merge if existing account emailVerified === true and has no googleId;
 *    otherwise reject pre-hijack merge and ask user to log in and link manually in profile
 * 3. no match → create new user with emailVerified=true and initialSetupCompleted=false
 */
export async function googleLoginUser(googleUser: GoogleUserInfo): Promise<{
  user?: AuthUser
  error?: string
  errorCode?: 'google_auth_failed' | 'google_account_disabled' | 'google_email_exists'
  merged?: boolean
  isNew?: boolean
}> {
  try {
    await connectDB()

    if (!googleUser.email_verified) {
      return { error: 'Google 帳號郵箱未驗證，請先驗證郵箱', errorCode: 'google_auth_failed' }
    }

    const normalizedEmail = googleUser.email.toLowerCase()

    // 1. Find by googleId (do not filter isActive so disabled users get a clear error instead of E11000 loop)
    let dbUser = await User.findOne({ googleId: googleUser.sub })
    if (dbUser) {
      if (!dbUser.isActive) {
        return { error: '此帳號已被停用，請聯絡管理員', errorCode: 'google_account_disabled' }
      }
      return { user: toAuthUser(dbUser) }
    }

    // 2. Find by email — block auto-merge of unverified email accounts (prevents pre-hijacking ATO)
    dbUser = await User.findOne({ email: normalizedEmail })
    if (dbUser) {
      if (!dbUser.isActive) {
        return { error: '此帳號已被停用，請聯絡管理員', errorCode: 'google_account_disabled' }
      }

      if (dbUser.emailVerified !== true || dbUser.googleId) {
        return {
          error: '此郵箱已註冊帳號，請先使用密碼登錄並在個人資料頁手動連結 Google 帳號',
          errorCode: 'google_email_exists'
        }
      }

      try {
        dbUser.googleId = googleUser.sub
        if (!dbUser.avatarUrl && googleUser.picture) {
          dbUser.avatarUrl = googleUser.picture
        }
        await dbUser.save()
        return { user: toAuthUser(dbUser), merged: true }
      } catch (mergeErr: any) {
        if (mergeErr?.code === 11000) {
          const reloaded = await User.findOne({ googleId: googleUser.sub })
          if (reloaded) {
            if (!reloaded.isActive) {
              return { error: '此帳號已被停用，請聯絡管理員', errorCode: 'google_account_disabled' }
            }
            return { user: toAuthUser(reloaded), merged: true }
          }
        }
        throw mergeErr
      }
    }

    // 3. Create new user — retry on username collision
    const baseName = googleUser.name || normalizedEmail.split('@')[0] || 'user'
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        const username = await generateUniqueUsername(baseName, attempt > 0)
        const newUser = await User.create({
          email: normalizedEmail,
          emailVerified: true,
          initialSetupCompleted: false,
          username,
          googleId: googleUser.sub,
          displayName: googleUser.name || username,
          avatarUrl: googleUser.picture || '',
          role: 'contributor',
          dialectPermissions: [],
          contributionCount: 0,
          reviewCount: 0,
          isActive: true
        })
        return { user: toAuthUser(newUser), isNew: true }
      } catch (createErr: any) {
        if (createErr?.code === 11000 && attempt < 2) continue
        throw createErr
      }
    }

    throw new Error('Failed to create user after retries')
  } catch (err) {
    console.error('Google login error:', err)
    return { error: 'Google 登錄失敗，請稍後重試', errorCode: 'google_auth_failed' }
  }
}

/** Generate a unique username from a base name — appends random suffix on collision */
async function generateUniqueUsername(base: string, forceRandom = false): Promise<string> {
  const sanitized = base.replace(/[^a-zA-Z0-9\u4e00-\u9fff\u3400-\u4dbf_-]/g, '_').replace(/_{2,}/g, '_').replace(/^_|_$/g, '').slice(0, 30) || 'user'

  const existing = await User.findOne({ username: sanitized }).select('_id').lean()
  if (!forceRandom && !existing) return sanitized

  for (let i = 0; i < 5; i++) {
    const suffix = Math.floor(1000 + Math.random() * 9000).toString()
    const candidate = `${sanitized.slice(0, 26)}_${suffix}`
    const dup = await User.findOne({ username: candidate }).select('_id').lean()
    if (!dup) return candidate
  }

  return `${sanitized.slice(0, 20)}_${Date.now().toString(36)}`
}

/**
 * Link a Google account to an active existing user (profile page "Link Google" flow).
 * Rejects inactive accounts, already-linked different Google accounts, or Google IDs bound to other users.
 */
export async function linkGoogleToUser(
  userId: string,
  googleUser: GoogleUserInfo
): Promise<{ success: boolean; user?: AuthUser; error?: string }> {
  try {
    await connectDB()

    if (!googleUser.email_verified) {
      return { success: false, error: 'Google 帳號郵箱未驗證，請先驗證郵箱' }
    }

    const user = await User.findOne({ _id: userId, isActive: true })
    if (!user) return { success: false, error: '帳戶已停用或不存在' }

    // 禁止靜默覆蓋既有 Google 綁定
    if (user.googleId && user.googleId !== googleUser.sub) {
      return { success: false, error: '此帳號已連結其他 Google 帳號，請先解除現有連結' }
    }

    // 檢查 googleId 是否已被其他用戶佔用
    const existingGoogle = await User.findOne({ googleId: googleUser.sub }).select('_id').lean()
    if (existingGoogle && existingGoogle._id.toString() !== userId) {
      return { success: false, error: '此 Google 帳號已連結到另一個用戶' }
    }

    if (user.googleId === googleUser.sub) {
      return { success: true, user: toAuthUser(user) }
    }

    user.googleId = googleUser.sub
    if (user.email.toLowerCase() === googleUser.email.toLowerCase()) {
      user.emailVerified = true
    }
    if (!user.avatarUrl && googleUser.picture) {
      user.avatarUrl = googleUser.picture
    }
    await user.save()
    return { success: true, user: toAuthUser(user) }
  } catch (err) {
    console.error('Link Google error:', err)
    return { success: false, error: '連結失敗，請稍後重試' }
  }
}

/**
 * Unlink Google from a user. Refuses if the user has no password set
 * (would leave them with no way to log in).
 */
export async function unlinkGoogleFromUser(
  userId: string
): Promise<{ success: boolean; error?: string }> {
  try {
    await connectDB()

    const user = await User.findOne({ _id: userId, isActive: true })
    if (!user) return { success: false, error: '帳戶已停用或不存在' }
    if (!user.googleId) return { success: false, error: '尚未連結 Google 帳號' }
    if (!user.passwordHash) {
      return { success: false, error: '無法解除連結：請先設定密碼，否則將無法登錄' }
    }

    user.googleId = undefined
    await user.save()
    return { success: true }
  } catch (err) {
    console.error('Unlink Google error:', err)
    return { success: false, error: '解除連結失敗，請稍後重試' }
  }
}

// Get user by ID
export async function getUserById(userId: string): Promise<IUser | null> {
  try {
    await connectDB()
    return await User.findById(userId)
  } catch {
    return null
  }
}

// Get auth user by ID
export async function getAuthUserById(userId: string): Promise<AuthUser | null> {
  const user = await getUserById(userId)
  return user ? toAuthUser(user) : null
}

// Convert IUser (or lean user document) to AuthUser
export function toAuthUser(user: Pick<IUser, '_id' | 'email' | 'username' | 'displayName' | 'avatarUrl' | 'role' | 'dialectPermissions'>): AuthUser {
  return {
    id: user._id.toString(),
    email: user.email,
    username: user.username,
    displayName: user.displayName,
    avatarUrl: user.avatarUrl,
    role: user.role,
    dialectPermissions: (user.dialectPermissions || []).map(p => ({
      dialectName: p.dialectName,
      role: p.role === 'reviewer' ? 'reviewer' : 'contributor'
    }))
  }
}

export async function getActiveAuthUserById(userId: string): Promise<AuthUser | null> {
  try {
    await connectDB()
    const user = await User.findOne({ _id: userId, isActive: true })
    return user ? toAuthUser(user) : null
  } catch {
    return null
  }
}

// Check user permission
export function hasPermission(userRole: string, requiredRole: string): boolean {
  const roleHierarchy = {
    contributor: 1,
    reviewer: 2,
    admin: 3
  }

  const userLevel = roleHierarchy[userRole as keyof typeof roleHierarchy] || 0
  const requiredLevel = roleHierarchy[requiredRole as keyof typeof roleHierarchy] || 0

  return userLevel >= requiredLevel
}

/** 貢獻者僅能在其方言權限內建/改詞條；審核員與管理員不校驗方言 */
export function canContributeToDialect(
  auth: { role: string; dialectPermissions?: Array<{ dialectName: string }> },
  dialectName: string
): boolean {
  if (auth.role === 'reviewer' || auth.role === 'admin') return true
  const allowed = (auth.dialectPermissions || []).map(p => p.dialectName)
  return allowed.length > 0 && allowed.includes(dialectName)
}

/** 取得用戶可審核的方言範圍：全局 reviewer/admin 回傳 'all'，方言級審核員回傳授權方言 ID 列表 */
export function getReviewableDialects(
  auth: { role: string; dialectPermissions?: Array<{ dialectName: string; role?: string }> }
): 'all' | string[] {
  if (auth.role === 'admin' || auth.role === 'reviewer') return 'all'
  return [...new Set(
    (auth.dialectPermissions || [])
      .filter(p => p.role === 'reviewer')
      .map(p => p.dialectName)
  )]
}

/** 檢查用戶是否具有任何審核權限（全局審核員/管理員，或至少一個方言的 reviewer 權限） */
export function hasAnyReviewPermission(
  auth: { role: string; dialectPermissions?: Array<{ dialectName: string; role?: string }> }
): boolean {
  const scope = getReviewableDialects(auth)
  return scope === 'all' || scope.length > 0
}

/** 檢查用戶是否有權審核指定方言的詞條 */
export function canReviewDialect(
  auth: { role: string; dialectPermissions?: Array<{ dialectName: string; role?: string }> },
  dialectName: string
): boolean {
  const scope = getReviewableDialects(auth)
  return scope === 'all' || (Boolean(dialectName) && scope.includes(dialectName))
}
