/**
 * 參考資料輔助事件類型與標籤常數（前後端單一真源）
 */

export type ReferenceHelperType =
  | 'jyutdict_pronunciation'
  | 'jyutjyu_template'
  | 'internal_dialect_template'
  | 'manual_reference_search'
  | 'morpheme_search'
  | 'morpheme_linked'
  | 'morpheme_unlinked'
  | 'external_etymon'

export type ReferenceHelperProvider =
  | 'jyutdict'
  | 'jyutjyu'
  | 'internal'
  | 'manual'
  | 'morpheme'
  | 'external_etymon'

export type ReferenceHelperAction = 'accepted' | 'rejected' | 'modified' | 'pending'

export const REFERENCE_HELPER_TYPES: ReferenceHelperType[] = [
  'jyutdict_pronunciation',
  'jyutjyu_template',
  'internal_dialect_template',
  'manual_reference_search',
  'morpheme_search',
  'morpheme_linked',
  'morpheme_unlinked',
  'external_etymon'
]

export const REFERENCE_HELPER_LABELS: Record<ReferenceHelperType, string> = {
  jyutdict_pronunciation: '泛粵典粵拼',
  jyutjyu_template: 'Jyutjyu 參考',
  internal_dialect_template: '其他方言參考',
  manual_reference_search: '手動參考搜尋',
  morpheme_search: '語素搜尋',
  morpheme_linked: '已連結語素',
  morpheme_unlinked: '未連結語素',
  external_etymon: '域外方音'
}

export interface ReferenceHelperEventPayload {
  entryId?: string
  clientEntryKey?: string
  lexemeId?: string
  helperType: ReferenceHelperType
  sourceProvider?: ReferenceHelperProvider
  field?: string
  sourceEntryId?: string
  sourceLexemeId?: string
  query?: string
  resultCount?: number
  originalContent?: unknown
  suggestedContent?: unknown
  acceptedContent?: unknown
  finalContent?: unknown
  userAction?: ReferenceHelperAction
  metadata?: Record<string, unknown>
}

export interface ReferenceHelperActionPayload {
  entryId?: string
  clientEntryKey?: string
  lexemeId?: string
  field?: string
  acceptedContent?: unknown
  finalContent?: unknown
  metadata?: Record<string, unknown>
}

export interface ReferenceHelperTypeStats {
  type: ReferenceHelperType
  label: string
  total: number
  pending: number
  accepted: number
  rejected: number
  modified: number
  reviewed: number
  adopted: number
  adoptionRate: number
  acceptanceRate: number
  modificationRate: number
  rejectionRate: number
}

export interface ReferenceHelperStats {
  total: number
  pending: number
  accepted: number
  rejected: number
  modified: number
  reviewed: number
  adopted: number
  adoptionRate: number
  acceptanceRate: number
  modificationRate: number
  rejectionRate: number
  byType: ReferenceHelperTypeStats[]
}
