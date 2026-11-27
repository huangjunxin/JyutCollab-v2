declare module '#auth-utils' {
  interface User {
    id: string
    email: string
    username: string
    displayName?: string
    avatarUrl?: string
    role: 'contributor' | 'reviewer' | 'admin'
    dialectPermissions: Array<{
      dialectName: string
      role: 'contributor' | 'reviewer'
    }>
  }
}

export {}
