/**
 * 泛粵字表 backup 導出純邏輯（FaanjyutV1Design.md §10.2 導出頁、§14.5 驗收）。
 *
 * 流式：DB 游標分批讀（ExportSource）→ 逐條序列化 NDJSON 行 → 寫入 ZIP（ExportOutput），
 * 每文件邊寫邊計 records + SHA-256（createHash），manifest.json 最後入包。
 */
import { createHash } from 'node:crypto'
import { FAANJYUT_SOURCE_BOOK } from '../../../shared/faanjyut'
import { FAANJYUT_METADATA_FIELDS } from '../../../shared/faanjyut-collaboration'
import { cellStateId } from './stable-id'

export const SOURCE_BOOK_FIELD: Record<string, 'sourceBook' | 'meta.sourceBook' | null> = {
  'columns.ndjson': null,
  'lexemes.ndjson': 'meta.sourceBook',
  'entries.ndjson': 'sourceBook',
  'external_etymons.ndjson': 'meta.sourceBook',
  'cell_states.ndjson': null,
  'comments.ndjson': null,
  'links.ndjson': null
}

/** 依字段位置取文檔的 sourceBook 值（純邏輯，供測試直接調用） */
export function docSourceBook(doc: Record<string, unknown>, field: 'sourceBook' | 'meta.sourceBook' | null): unknown {
  if (field === 'meta.sourceBook') {
    return (doc.meta as Record<string, unknown> | undefined)?.sourceBook
  }
  if (field === 'sourceBook') return doc.sourceBook
  return undefined
}

/** 7 類 NDJSON 文件與其 DB 集合（文件名/鍵名對齊導入契約） */
export const EXPORT_FILES: Array<{
  name: string
  draftFiltered: boolean
  stripStyle: boolean
}> = [
  { name: 'columns.ndjson', draftFiltered: false, stripStyle: true },
  { name: 'lexemes.ndjson', draftFiltered: true, stripStyle: false },
  { name: 'entries.ndjson', draftFiltered: true, stripStyle: false },
  { name: 'external_etymons.ndjson', draftFiltered: true, stripStyle: false },
  { name: 'cell_states.ndjson', draftFiltered: true, stripStyle: false },
  { name: 'comments.ndjson', draftFiltered: true, stripStyle: false },
  { name: 'links.ndjson', draftFiltered: true, stripStyle: false }
]

/** includeAudit=true 時追加的歷史文件 */
export const EDIT_HISTORIES_FILE = 'edit_histories.ndjson'
export const CELL_HISTORY_FILE = 'cell_history.ndjson'
export const ROW_HISTORY_FILE = 'row_history.ndjson'

export interface ExportOptions {
  includeDrafts: boolean
  includeAudit: boolean
  includeStyles: boolean
}

export interface ExportManifest {
  exportType: 'backup'
  exportId: string
  generatedAt: string
  options: ExportOptions
  files: Record<string, { records: number; sha256: string }>
}

export type ExportFileName =
  | typeof EXPORT_FILES[number]['name']
  | typeof EDIT_HISTORIES_FILE
  | typeof CELL_HISTORY_FILE
  | typeof ROW_HISTORY_FILE

export interface ExportSource {
  iterateDocs(name: ExportFileName): AsyncIterable<Record<string, unknown>>
  /** 泛粵 Entry 的 _id（保留予測試 fake 或舊適配器；若實作 iterateEditHistoriesByEntryIds 則走索引查詢） */
  iterateFaanjyutEntryIds(): AsyncIterable<string>
  iterateEditHistories(): AsyncIterable<Record<string, unknown>>
  /** 按已導出對象 ID 走索引分批查詢 edit_histories（避免全表掃描） */
  iterateEditHistoriesByEntryIds?(entryIds: string[]): AsyncIterable<Record<string, unknown>>
  /** 導出 faanjyut_cell_history（includeAudit 時可選） */
  iterateCellHistory?(excludedLexemeIds: Set<string>): AsyncIterable<Record<string, unknown>>
  /** 導出 faanjyut_row_history（includeAudit 時可選） */
  iterateRowHistory?(excludedLexemeIds: Set<string>): AsyncIterable<Record<string, unknown>>
}

export interface ExportOutput {
  writeFile(name: string, lines: Iterable<string> | AsyncIterable<string>): Promise<void>
  finalize(): Promise<{ fileSize: number }>
  abort(): Promise<void>
}

export interface ExportBatchDocLike {
  id: string
  fileName?: string
  fileSize?: number
  options?: Partial<ExportOptions>
  status?: string
  filePath?: string
  createdBy?: string
  error?: string | null
  startedAt?: Date | string
  completedAt?: Date | string | null
  createdAt?: Date | string
  [key: string]: unknown
}

export interface ExportBatchSummary {
  id: string
  fileName: string
  fileSize: number | null
  options: ExportOptions
  status: string
  createdBy: string
  error: string | null
  startedAt: string | null
  completedAt: string | null
  createdAt: string | null
  downloadable: boolean
}

function toIsoOrNull(value: Date | string | null | undefined): string | null {
  if (value instanceof Date) return value.toISOString()
  if (typeof value === 'string' && value.length > 0) return value
  return null
}

export function summarizeExportBatch(doc: ExportBatchDocLike): ExportBatchSummary {
  return {
    id: doc.id,
    fileName: doc.fileName ?? `${doc.id}.zip`,
    fileSize: typeof doc.fileSize === 'number' ? doc.fileSize : null,
    options: {
      includeDrafts: doc.options?.includeDrafts ?? false,
      includeAudit: doc.options?.includeAudit ?? false,
      includeStyles: doc.options?.includeStyles ?? false
    },
    status: doc.status ?? 'unknown',
    createdBy: doc.createdBy ?? '',
    error: doc.error ?? null,
    startedAt: toIsoOrNull(doc.startedAt),
    completedAt: toIsoOrNull(doc.completedAt),
    createdAt: toIsoOrNull(doc.createdAt),
    downloadable: doc.status === 'completed' && Boolean(doc.filePath)
  }
}

export function isDraftLexeme(doc: Record<string, unknown>): boolean {
  const status = doc.status as { publicationStatus?: string } | undefined
  return status?.publicationStatus === 'draft'
}

interface DraftFilterContext {
  draftLexemeIds: Set<string>
  draftCellIds: Set<string>
  draftEtymonIds: Set<string>
}

function commentRefsDraft(doc: Record<string, unknown>, ctx: DraftFilterContext): boolean {
  const targetId = String(doc.targetId ?? '')
  if (doc.targetType === 'lexeme') return ctx.draftLexemeIds.has(targetId)
  if (doc.targetType === 'cell') return ctx.draftCellIds.has(targetId)
  if (doc.targetType === 'externalEtymon') return ctx.draftEtymonIds.has(targetId)
  return false
}

function linkRefsDraft(doc: Record<string, unknown>, ctx: DraftFilterContext): boolean {
  return (
    ctx.draftLexemeIds.has(String(doc.fromLexemeId ?? '')) ||
    (doc.toLexemeId != null && ctx.draftLexemeIds.has(String(doc.toLexemeId)))
  )
}

function draftSkipPredicate(
  name: ExportFileName
): (doc: Record<string, unknown>, ctx: DraftFilterContext) => boolean {
  switch (name) {
    case 'comments.ndjson':
      return commentRefsDraft
    case 'links.ndjson':
      return linkRefsDraft
    default:
      return (doc, ctx) => ctx.draftLexemeIds.has(String(doc.lexemeId ?? ''))
  }
}

function serializeDoc(doc: Record<string, unknown>): string {
  return `${JSON.stringify(doc)}\n`
}

async function writeFileStream(
  output: ExportOutput,
  name: ExportFileName,
  iterate: AsyncIterable<Record<string, unknown>>,
  transform: (doc: Record<string, unknown>) => Record<string, unknown> | null
): Promise<{ records: number; sha256: string }> {
  const hash = createHash('sha256')
  let records = 0

  async function* lines(): AsyncGenerator<string> {
    for await (const doc of iterate) {
      const lineDoc = transform(doc)
      if (lineDoc === null) continue
      const line = serializeDoc(lineDoc)
      hash.update(line, 'utf8')
      records += 1
      yield line
    }
  }

  await output.writeFile(name, lines())
  return { records, sha256: hash.digest('hex') }
}

export interface BackupExportResult {
  manifest: ExportManifest
  fileSize: number
}

export async function runBackupExport(input: {
  source: ExportSource
  output: ExportOutput
  options: ExportOptions
  exportId: string
  generatedAt: string
}): Promise<BackupExportResult> {
  const { source, output, options, exportId, generatedAt } = input
  const files: ExportManifest['files'] = {}
  const draftCtx: DraftFilterContext = {
    draftLexemeIds: new Set<string>(),
    draftCellIds: new Set<string>(),
    draftEtymonIds: new Set<string>()
  }
  const allColumnIds: string[] = []
  const metadataColumnIds: string[] = []
  const exportedLexemeIds: string[] = []
  const exportedAuditIds = new Set<string>()

  for (const file of EXPORT_FILES) {
    const skipDraft = file.draftFiltered && !options.includeDrafts ? draftSkipPredicate(file.name) : null
    const transform = (doc: Record<string, unknown>): Record<string, unknown> | null => {
      const sourceField = SOURCE_BOOK_FIELD[file.name] ?? null
      if (sourceField !== null && docSourceBook(doc, sourceField) !== FAANJYUT_SOURCE_BOOK) return null
      if (skipDraft && skipDraft(doc, draftCtx)) {
        const docId = String(doc.id ?? '')
        if (docId) {
          if (file.name === 'cell_states.ndjson') draftCtx.draftCellIds.add(docId)
          else if (file.name === 'external_etymons.ndjson') draftCtx.draftEtymonIds.add(docId)
        }
        return null
      }
      if (file.name === 'columns.ndjson') {
        const colId = String(doc.id ?? '')
        if (colId) {
          allColumnIds.push(colId)
          const letter = String(doc.sourceColumnLetter ?? '')
          if (FAANJYUT_METADATA_FIELDS[letter]) metadataColumnIds.push(colId)
        }
      } else if (file.name === 'lexemes.ndjson') {
        const lexId = String(doc.id ?? '')
        if (lexId) exportedLexemeIds.push(lexId)
      } else if (file.name === 'entries.ndjson' || file.name === 'external_etymons.ndjson') {
        if (doc._id != null) exportedAuditIds.add(String(doc._id))
      }
      if (file.stripStyle && !options.includeStyles && doc.style !== undefined) {
        const { style: _dropped, ...rest } = doc
        return rest
      }
      return doc
    }
    const collectedDraftLexemes: string[] = []
    const { records, sha256 } = await writeFileStream(output, file.name, source.iterateDocs(file.name), (doc) => {
      if (file.name === 'lexemes.ndjson') {
        if (docSourceBook(doc, 'meta.sourceBook') !== FAANJYUT_SOURCE_BOOK) return null
        if (!options.includeDrafts && isDraftLexeme(doc)) {
          const lexId = String(doc.id ?? '')
          if (lexId) collectedDraftLexemes.push(lexId)
          return null
        }
      }
      return transform(doc)
    })
    for (const id of collectedDraftLexemes) {
      draftCtx.draftLexemeIds.add(id)
      // 同步標記無 CellState 文檔的草稿格 ID，避免草稿格批注洩漏
      for (const columnId of allColumnIds) {
        draftCtx.draftCellIds.add(cellStateId(id, columnId))
      }
    }
    files[file.name] = { records, sha256 }
  }

  if (options.includeAudit) {
    // 匯集所有已導出泛粵對象對應的 EditHistory.entryId（Entry _id、ExternalEtymon _id、元數據格鍵）
    for (const lexemeId of exportedLexemeIds) {
      for (const columnId of metadataColumnIds) {
        exportedAuditIds.add(`faanjyut:${lexemeId}:${columnId}`)
      }
    }

    if (source.iterateEditHistoriesByEntryIds) {
      const targetIds = [...exportedAuditIds]
      const { records, sha256 } = await writeFileStream(
        output,
        EDIT_HISTORIES_FILE,
        source.iterateEditHistoriesByEntryIds(targetIds),
        (doc) => doc
      )
      files[EDIT_HISTORIES_FILE] = { records, sha256 }
    } else {
      const allowedEntryIds = new Set(exportedAuditIds)
      if (allowedEntryIds.size === 0) {
        for await (const entryId of source.iterateFaanjyutEntryIds()) {
          allowedEntryIds.add(entryId)
        }
      }
      const { records, sha256 } = await writeFileStream(
        output,
        EDIT_HISTORIES_FILE,
        source.iterateEditHistories(),
        (doc) => {
          if (!allowedEntryIds.has(String(doc.entryId ?? ''))) return null
          return doc
        }
      )
      files[EDIT_HISTORIES_FILE] = { records, sha256 }
    }

    if (source.iterateCellHistory) {
      const { records, sha256 } = await writeFileStream(
        output,
        CELL_HISTORY_FILE,
        source.iterateCellHistory(draftCtx.draftLexemeIds),
        (doc) => doc
      )
      files[CELL_HISTORY_FILE] = { records, sha256 }
    }

    if (source.iterateRowHistory) {
      const { records, sha256 } = await writeFileStream(
        output,
        ROW_HISTORY_FILE,
        source.iterateRowHistory(draftCtx.draftLexemeIds),
        (doc) => doc
      )
      files[ROW_HISTORY_FILE] = { records, sha256 }
    }
  }

  const manifest: ExportManifest = {
    exportType: 'backup',
    exportId,
    generatedAt,
    options: { ...options },
    files
  }

  await output.writeFile('manifest.json', [`${JSON.stringify(manifest)}\n`])

  const { fileSize } = await output.finalize()
  return { manifest, fileSize }
}
