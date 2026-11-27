export interface WorkspaceColumn {
  id: string
  label: string
  shortLabel?: string
  fullName?: string
  sourceColumnLetter?: string
  sourceRole: string
  dialectId?: string
  languageCode?: string
  canEdit: boolean
  style?: {
    color?: string
    defaultTextColor?: string
    backgroundColor?: string
    foregroundColor?: string
  } | null
  sourceMeta?: { note?: string }
}

export interface WorkspaceCell {
  raw?: string
  state?: string
  version?: number
  commentCount?: number
}

export interface WorkspaceRow {
  id: string
  sourceKey?: string
  definitionRaw?: string
  representativeChar?: { raw?: string; display?: string }
  cells: Partial<Record<string, WorkspaceCell>>
}

export interface CellAddress {
  lexemeId: string
  columnId: string
}
export type WorkspaceCellChange = CellAddress & { value: string; version: number }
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
}
export interface WorkspacePreferences {
  matrixColumns: string[]
  widths: Record<string, number>
  presets: WorkspacePreset[]
  frozenColumnIds: string[]
  currentPresetId: string | null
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
  error?: string
  mutationId?: string
}
export type EditSession = CellDraft & { token: string; expiresAt: string }
export type CellLease = CellAddress & {
  userId: string
  sessionId: string
  name?: string
  expiresAt: string
}
