export interface DialectPermission {
  dialectName: string
  role: 'contributor' | 'reviewer'
}

export type AuthUserDialectPermission = DialectPermission

export interface AuthUser {
  id: string
  email: string
  username: string
  displayName?: string
  avatarUrl?: string
  role: 'contributor' | 'reviewer' | 'admin'
  dialectPermissions: DialectPermission[]
}

export interface RegisterData {
  email: string
  username: string
  password: string
  displayName?: string
  location?: string
  nativeDialect?: string
  /** 可編輯的方言點（多選，至少一項） */
  dialects: string[]
  turnstileToken?: string
}

export interface LoginData {
  email: string
  password: string
}
