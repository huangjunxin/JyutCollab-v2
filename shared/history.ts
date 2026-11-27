export type EditHistoryAction = 'create' | 'update' | 'delete' | 'status_change'

export interface EditHistory {
  id: string
  entryId: string
  userId: string
  beforeSnapshot: Record<string, unknown>
  afterSnapshot: Record<string, unknown>
  changedFields: string[]
  action: EditHistoryAction
  comment?: string
  createdAt: string
  isReverted: boolean
  revertedAt?: string
  revertedBy?: string
  user?: {
    id: string
    username: string
    displayName?: string
  }
}

export interface PaginatedResponse<T> {
  data: T[]
  total: number
  page: number
  perPage: number
  totalPages: number
}
