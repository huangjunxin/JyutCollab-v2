// Re-export from auth types
export * from './auth'
import type { DialectPermission } from './auth'

// Entry types - 根據 PRD 要求設計；方言與 shared/dialects 統一
import type { EntryDTO } from '~shared/types/entries'

export type * from '~shared/types/entries'

export interface Entry extends EntryDTO {
  _tempId?: string
  _isNew?: boolean
  _isDirty?: boolean
  _revisionEditing?: boolean
  pendingRevision?: PendingRevisionSummary | null
}

export interface PendingRevisionSummary {
  id: string
  submittedBy: string
  submittedAt: string
  changedFields: string[]
  updatedAt: string
}

export interface EntryRevision {
  id: string
  entryId: string
  baseVersion: number
  proposedData: Record<string, any>
  changedFields: string[]
  note?: string
  status: 'pending' | 'approved' | 'rejected' | 'withdrawn'
  submittedBy: string
  submittedAt: string
  reviewedBy?: string
  reviewedAt?: string
  reviewNotes?: string
}

// User types
export interface User {
  id: string
  email: string
  username: string
  displayName?: string
  avatarUrl?: string
  location?: string
  nativeDialect?: string
  role: 'contributor' | 'reviewer' | 'admin'
  bio?: string
  dialectPermissions: DialectPermission[]
  contributionCount: number
  reviewCount: number
  isActive: boolean
  createdAt: string
  updatedAt: string
}

// API Response types
export interface APIResponse<T = unknown> {
  data?: T
  error?: string
  message?: string
  success: boolean
}

export interface PaginatedResponse<T> {
  data: T[]
  total: number
  page: number
  perPage: number
  totalPages: number
}

export interface SiteStats {
  total: number
  approved: number
  pending: number
  rejected: number
  contributors: number
  activeContributors: number
  recentContributions: number
}

export interface UserStats {
  total: number
  pending: number
  approved: number
  rejected: number
}

export interface ReviewerStats {
  pending: number
  reviewedByMe: number
}

// Re-export jyutdict types
export * from './jyutdict'
