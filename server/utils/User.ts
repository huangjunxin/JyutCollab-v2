import mongoose from 'mongoose'

interface IUserDialectPermission {
  dialectName: string
  role?: 'contributor' | 'reviewer'
}

export interface IUser {
  _id: string
  username: string
  email: string
  emailVerified?: boolean
  initialSetupCompleted?: boolean
  passwordHash?: string
  googleId?: string
  displayName?: string
  avatarUrl?: string
  location?: string
  nativeDialect?: string
  role: 'contributor' | 'reviewer' | 'admin'
  bio?: string
  dialectPermissions: IUserDialectPermission[]
  /** 審計 M52：泛粵矩陣頁列選擇偏好（§6.2 服務端記住該用戶上次列選擇） */
  faanjyutMatrixColumns?: string[]
  faanjyutWorkspacePreferences?: Record<string, unknown>
  contributionCount: number
  reviewCount: number
  isActive: boolean
  createdAt: Date
  updatedAt: Date
}

const UserSchema = new mongoose.Schema<IUser>({
  username: {
    type: String,
    required: true,
    unique: true,
    trim: true,
    minlength: 2,
    maxlength: 50
  },
  email: {
    type: String,
    required: true,
    unique: true,
    lowercase: true,
    trim: true
  },
  emailVerified: {
    type: Boolean,
    default: false
  },
  initialSetupCompleted: {
    type: Boolean,
    default: true
  },
  passwordHash: {
    type: String,
    required: false
  },
  googleId: {
    type: String,
    sparse: true,
    unique: true
  },
  displayName: {
    type: String,
    trim: true,
    maxlength: 100
  },
  avatarUrl: {
    type: String
  },
  location: {
    type: String,
    maxlength: 100
  },
  nativeDialect: {
    type: String
  },
  role: {
    type: String,
    enum: ['contributor', 'reviewer', 'admin'],
    default: 'contributor'
  },
  bio: {
    type: String,
    maxlength: 500
  },
  dialectPermissions: [{
    dialectName: { type: String, required: true },
    role: { type: String, enum: ['contributor', 'reviewer'] }
  }],
  // 審計 M52：泛粵矩陣列選擇偏好（普通 user preference，非 SavedView）
  faanjyutMatrixColumns: {
    type: [String],
    default: undefined
  },
  faanjyutWorkspacePreferences: { type: mongoose.Schema.Types.Mixed },
  contributionCount: {
    type: Number,
    default: 0
  },
  reviewCount: {
    type: Number,
    default: 0
  },
  isActive: {
    type: Boolean,
    default: true
  }
}, {
  timestamps: true,
  collection: 'users'
})

// email/username already have unique: true on schema, which creates indexes — no extra index() needed

export const User: mongoose.Model<IUser> = mongoose.models.User as mongoose.Model<IUser> || mongoose.model<IUser>('User', UserSchema)
