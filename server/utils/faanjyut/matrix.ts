import { FAANJYUT_METADATA_FIELDS } from '../../../shared/faanjyut-collaboration'
/**
 * 泛粵矩陣只讀 API 純邏輯（見 FaanjyutV1Design.md §6/§12）：
 * 列選擇與 canEdit 計算、格四態推導、內存 pivot、響應體積估算。
 * 本模塊不觸庫，供 handler 薄殼與 vitest 直接測試。
 */

/** 未指定列時的默認常用列集（本人可編輯列 + 廣州、香港） */
export const MATRIX_DEFAULT_DIALECT_IDS = ['guangzhou', 'hongkong'] as const

/** 矩陣可查詢的列角色（域外格一律只讀，但仍作矩陣列下發） */
export const MATRIX_COLUMN_SOURCE_ROLES = ['domestic', 'external'] as const

export interface MatrixUser {
  role: string
  dialectPermissions?: Array<{ dialectName: string; role?: string }>
}

/** 列文檔的最小結構（handler 傳 lean 結果，測試傳內存 fake） */
export interface MatrixColumnDoc {
  id: string
  sourceRole: string
  status: string
  dialectId?: string
  languageCode?: string
  label: string
  shortLabel?: string
  order?: { originalOrder?: number }
  style?: { color?: string; defaultTextColor?: string } | null
}

export interface MatrixSelectedColumn extends MatrixColumnDoc {
  canEdit: boolean
}

export type ColumnSelectionResult =
  | { ok: true; columns: MatrixSelectedColumn[] }
  | { ok: false; error: string }

export type MatrixCellStateName = 'null' | 'normal' | 'absent' | 'cleared'

/** 格狀態文檔的最小結構 */
export interface MatrixCellDoc {
  id?: string
  lexemeId: string
  columnId: string
  raw?: string
  status?: {
    flags?: {
      explicitlyAbsent?: boolean
      explicitlyCleared?: boolean
      [key: string]: unknown
    }
  }
  source?: { sourceCell?: string }
  editedAfterImport?: boolean
  version?: number
}

/** 格視圖（§6.3 四態；UI 據 state 渲染，absent 顯示 `_`） */
export interface MatrixCellView {
  state: MatrixCellStateName
  raw?: string
  sourceCell?: string
  editedAfterImport?: boolean
  version?: number
}

/**
 * 詞條文檔的最小結構（handler 傳 lean 結果，測試傳內存 fake）：
 * 供無 cell_state 的 domestic 格回退取值（值只在 entries.phonetic.original）。
 */
export interface MatrixEntryDoc {
  lexemeId?: string
  dialect?: { name?: string }
  phonetic?: { original?: string | string[] | null }
  meta?: {
    sourceCell?: string
    sourceColumnIndex?: number
    editedAfterImport?: boolean
  }
}

/** 詞條文檔的最小結構 */
export interface MatrixLexemeDoc {
  id: string
  meta?: {
    sourceKey?: string
    matrixOrder?: number
    representativeChar?: { raw?: string; display?: string; warnings?: string[] }
    compositePronunciation?: {
      raw?: string
      display?: string
      markers?: { hasQuestion?: boolean; hasBang?: boolean }
    }
    definitionRaw?: string
    pos?: string
    theme?: { level1?: string; level2?: string; level3?: string }
  }
  status?: { publicationStatus?: string }
}

export interface MatrixRow {
  id: string
  sourceKey?: string
  representativeChar?: { raw?: string; display?: string; warnings?: string[] }
  compositePronunciation?: {
    raw?: string
    display?: string
    markers?: { hasQuestion?: boolean; hasBang?: boolean }
  }
  /** 2026-08-06 行頭「釋義」列：完整釋義原文（前端簡化截斷展示） */
  definitionRaw?: string
  matrixOrder?: number
  publicationStatus?: string
  cells: Record<string, MatrixCellView>
}

export function canEditColumn(column: MatrixColumnDoc, user: MatrixUser): boolean {
  if (column.status !== 'active') return false
  if (column.sourceRole !== 'domestic' && column.sourceRole !== 'external') return false
  if (!user) return false
  if (user.role === 'admin' || column.sourceRole === 'external') return true
  if (!column.dialectId) return false
  return (user.dialectPermissions ?? []).some((p) => p.dialectName === column.dialectId)
}

/**
 * 列選擇（§6.2）：
 * - 指定 requestedColumnIds：去重後按 order.originalOrder 排序；
 *   未命中（不存在/非矩陣列）的 id 靜默略過。
 * - 未指定：默認列集 = 本人可編輯的域內列 + 廣州/香港列（去重、按 originalOrder 排序），不截斷。
 */
export function buildColumnSelection(args: {
  allColumns: MatrixColumnDoc[]
  requestedColumnIds?: string[]
  user: MatrixUser
}): ColumnSelectionResult {
  const { allColumns, requestedColumnIds, user } = args
  const byId = new Map(allColumns.map((c) => [c.id, c]))
  const isDefault = !requestedColumnIds || requestedColumnIds.length === 0

  let picked: MatrixColumnDoc[]
  if (isDefault) {
    const seen = new Set<string>()
    picked = allColumns.filter((c) => {
      const isMine = c.sourceRole === 'domestic' && canEditColumn(c, user)
      const isDefaultDialect = !!c.dialectId
        && (MATRIX_DEFAULT_DIALECT_IDS as readonly string[]).includes(c.dialectId)
      if (!isMine && !isDefaultDialect) return false
      if (seen.has(c.id)) return false
      seen.add(c.id)
      return true
    })
  } else {
    const uniqueIds = [...new Set(requestedColumnIds)]
    picked = uniqueIds
      .map((id) => byId.get(id))
      .filter((c): c is MatrixColumnDoc => !!c)
  }

  picked = [...picked].sort(
    (a, b) => (a.order?.originalOrder ?? 0) - (b.order?.originalOrder ?? 0)
  )

  return {
    ok: true,
    columns: picked.map((c) => ({ ...c, canEdit: canEditColumn(c, user) }))
  }
}

/**
 * 格四態推導（§6.3）：
 * 無文檔 → null；flags.explicitlyAbsent → absent；flags.explicitlyCleared → cleared；
 * 否則 normal（有值，顯示 raw）。absent 優先於 cleared。
 */
type CellContent = Pick<MatrixCellDoc, 'status' | 'raw' | 'source' | 'version' | 'editedAfterImport'>

export function computeCellState(cell: CellContent | null | undefined): MatrixCellView {
  if (!cell) return { state: 'null' }
  const flags = cell.status?.flags ?? {}
  const base = {
    sourceCell: cell.source?.sourceCell,
    editedAfterImport: cell.editedAfterImport,
    version: cell.version
  }
  if (flags.restoredNull) return { ...base, state: 'null' }
  if (flags.explicitlyAbsent) return { ...base, state: 'absent', raw: cell.raw }
  if (flags.explicitlyCleared) return { ...base, state: 'cleared', raw: cell.raw }
  return { ...base, state: 'normal', raw: cell.raw }
}

/** 域內方音的原文取自 Entry。 */
export function entryCellView(entry: MatrixEntryDoc | null | undefined): MatrixCellView {
  if (!entry) return { state: 'null' }
  const original = entry.phonetic?.original
  const raw = typeof original === 'string' && original.length > 0
    ? original
    : Array.isArray(original)
      ? original.join(' ')
      : undefined
  return {
    state: 'normal',
    raw,
    sourceCell: entry.meta?.sourceCell,
    editedAfterImport: entry.meta?.editedAfterImport ?? false
  }
}

export type MatrixValueColumn = { id: string; sourceRole?: string; dialectId?: string; sourceColumnLetter?: string }

export function metadataPath(column: MatrixValueColumn) {
  if (column.sourceRole !== 'meta') return
  const field = FAANJYUT_METADATA_FIELDS[column.sourceColumnLetter ?? '']
  if (field === 'compositePronunciation' || field === 'representativeChar') return field + '.raw'
  return field
}

export function metadataValue(meta: Record<string, unknown> | undefined, path: string): string {
  if (!meta) return ''
  const [field, sub] = path.split('.')
  const value = meta[field!]
  const raw = sub ? (value as Record<string, unknown> | null)?.[sub]
    : field === 'headword' ? value ?? meta.commonCharCandidates : value
  return typeof raw === 'string' ? raw : ''
}

/** 格狀態保存明確操作及原文例外。只有批註的格亦沿用詞條或方音的值。 */
export function resolveMatrixCell(
  column: MatrixValueColumn, cell: CellContent | null | undefined,
  meta?: Record<string, unknown>, entry?: MatrixEntryDoc | null,
): MatrixCellView {
  const view = computeCellState(cell)
  if (view.state === 'absent' || view.state === 'cleared' || view.raw || cell?.status?.flags?.restoredNull) return view
  const path = metadataPath(column)
  const projected = column.sourceRole === 'domestic' ? entryCellView(entry) : undefined
  const raw = path ? metadataValue(meta, path) : projected?.raw
  if (!raw) return cell ? { ...view, state: 'null' } : { state: 'null' }
  const result: MatrixCellView = { ...projected, state: 'normal', raw }
  if (cell) result.version = cell.version ?? 0
  return result
}

export function pivotMatrix(args: {
  lexemes: MatrixLexemeDoc[]
  cells: MatrixCellDoc[]
  columns: MatrixValueColumn[]
  entries?: MatrixEntryDoc[]
  cellFilter?: MatrixCellStateName
}): MatrixRow[] {
  const { lexemes, cells, columns, entries = [], cellFilter } = args
  const cellByKey = new Map(cells.map((c) => [`${c.lexemeId}::${c.columnId}`, c]))
  // 無 cell_state 的 domestic 格回退：按 (lexemeId, dialectId) 匹配 Entry
  const entryByLexemeDialect = new Map<string, MatrixEntryDoc>()
  for (const e of entries) {
    if (e.lexemeId && e.dialect?.name) {
      entryByLexemeDialect.set(`${e.lexemeId}::${e.dialect.name}`, e)
    }
  }

  const rows: MatrixRow[] = lexemes.map((lex) => {
    const cellViews: Record<string, MatrixCellView> = {}
    for (const col of columns) {
      const entry = entryByLexemeDialect.get(`${lex.id}::${col.dialectId}`)
      const cell = cellByKey.get(`${lex.id}::${col.id}`)
      cellViews[col.id] = resolveMatrixCell(col, cell, lex.meta, entry)
    }
    return {
      id: lex.id,
      sourceKey: lex.meta?.sourceKey,
      representativeChar: lex.meta?.representativeChar,
      compositePronunciation: lex.meta?.compositePronunciation,
      definitionRaw: lex.meta?.definitionRaw,
      matrixOrder: lex.meta?.matrixOrder,
      publicationStatus: lex.status?.publicationStatus,
      cells: cellViews
    }
  })

  if (!cellFilter) return rows
  return rows.filter((row) =>
    columns.some((col) => row.cells[col.id]?.state === cellFilter)
  )
}

/**
 * 全量矩陣列清單（列選擇器用）：所有 domestic/external 且 active 的列，
 * 按 order.originalOrder 排序並附 per-column canEdit。不截斷、不過濾。
 */
export function listMatrixColumns(args: {
  allColumns: MatrixColumnDoc[]
  user: MatrixUser
}): MatrixSelectedColumn[] {
  const { allColumns, user } = args
  return [...allColumns]
    .sort((a, b) => (a.order?.originalOrder ?? 0) - (b.order?.originalOrder ?? 0))
    .map((c) => ({ ...c, canEdit: canEditColumn(c, user) }))
}

/** 響應體積估算（§6.6 性能預算守衛：50 行 × N 列；選列多時需留意 payload 增長） */
export function estimatePayloadBytes(data: unknown): number {
  return Buffer.byteLength(JSON.stringify(data), 'utf8')
}
