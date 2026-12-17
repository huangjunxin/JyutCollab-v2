export type WorkspaceDensity = 'ultra' | 'compact' | 'standard' | 'comfortable'

export type WorkspaceSortBy =
  | 'matrixOrder'
  | 'composite'
  | 'headword'
  | 'updatedAt'
  | 'completeness'

export interface WorkspaceColumn {
  id: string
  label: string
  defaultWidth?: number
  customLabel?: string
  aliases?: string[]
  rawLabel?: string
  shortLabel?: string
  fullName?: string
  fullNameNote?: string
  sourceColumnLetter?: string
  sourceRole: string
  dialectId?: string
  languageCode?: string
  canEdit: boolean
  filledCount?: number
  style?: {
    color?: string
    defaultTextColor?: string
    backgroundColor?: string
    foregroundColor?: string
  } | null
  sourceMeta?: { note?: string }
}

export interface WorkspaceCell {
  sourceCell?: string
  raw?: string
  state?: string
  version?: number
  commentCount?: number
  unresolvedCount?: number
}

export interface WorkspaceRowLink {
  id: string
  toLexemeId: string | null
  targetKey: string | null
  targetRaw: string | null
  type: string | null
  broken: boolean
  unresolved: boolean
}

export interface WorkspaceRow {
  canWithdraw?: boolean
  commentCount?: number
  unresolvedCount?: number
  archive?: { reason: string; userDisplay?: string; createdAt?: string; canRestore: boolean }
  id: string
  sourceRow?: number
  sourceKey?: string
  definitionRaw?: string
  representativeChar?: { raw?: string; display?: string }
  compositePronunciation?: { raw?: string; display?: string }
  theme?: { level1?: string; level2?: string; level3?: string }
  links?: WorkspaceRowLink[]
  cells: Partial<Record<string, WorkspaceCell>>
}

export interface CellAddress {
  lexemeId: string
  columnId: string
}

import type { ColumnFilterRule } from '~shared/faanjyut-filter'
export type { ColumnFilterRule }

export interface WorkspaceFilterSnapshot {
  q?: string
  scope?: string
  regex?: boolean
  cellFilter?: string
  match?: string
  columnFilters?: ColumnFilterRule[]
  columnFilterLogic?: 'and' | 'or'
  theme?: string
  rowMark?: string
  hasComments?: boolean
  source?: string
  sortBy?: WorkspaceSortBy
  sortDir?: 'asc' | 'desc'
}

export type WorkspaceCellChange = CellAddress & { value: string; version: number; state?: string }

export interface WorkspaceThemeOption {
  value: string
  label: string
  level: 1 | 2 | 3
  parentValue?: string
}

export interface WorkspacePreset {
  id: string
  name: string
  columnIds: string[]
  frozenColumnIds: string[]
  density?: WorkspaceDensity
  filters?: WorkspaceFilterSnapshot
  pinned?: boolean
  builtin?: boolean
}

export interface WorkspaceDisplay {
  brief?: boolean
  darkEmpty?: boolean
  hideProgress?: boolean
  sourceRows?: boolean
  letters?: boolean
  enterUp?: boolean
  symbols?: boolean
}

export interface WorkspacePreferences {
  display: WorkspaceDisplay
  references: string[]
  favorites: string[]
  matrixColumns: string[]
  widths: Record<string, number>
  presets: WorkspacePreset[]
  frozenColumnIds: string[]
  currentPresetId: string | null
  density: WorkspaceDensity
}

export interface WorkspacePresence {
  userId: string
  sessionId: string
  name?: string
  displayName?: string
  selected?: CellAddress | null
  editing?: CellAddress | null
  expiresAt?: string
}

export interface CellDraft extends CellAddress {
  value: string
  baseValue: string
  baseVersion: number
  updatedAt: number
  baseState?: string
  error?: string
  cursor?: [number, number]
  conflict?: boolean
  mutationId?: string
  sourceKey?: string
  representativeChar?: string
  definitionSnippet?: string
}

export type EditSession = CellDraft & {
  token: string
  expiresAt: string
  originalDraft?: CellDraft
  ready?: Promise<boolean>
  cancelled?: boolean
}

export type CellWrite = CellAddress & {
  value: string
  baseVersion: number
}

export type SavedCell = CellAddress & {
  previousVersion?: number
  previousValue: string
  previousState: string
  state: string
  value: string
  version: number
}

export type CellLease = CellAddress & {
  userId: string
  sessionId: string
  name?: string
  expiresAt: string
}
