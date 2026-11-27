/**
 * 泛粵導入涉及的 7 個 collection 與其 Mongoose 模型（索引計劃的 expected 來源）。
 *
 * 索引一律由 scripts/migrate-faanjyut-indexes.ts 管理，importer 不調 syncIndexes()
 * （見 ImportDataContract.md §10、ImplementationPlan P1 任務 4）。
 */
import type { IndexKeySpec, IndexOptions } from './index-plan'
import { Lexeme } from '../Lexeme'
import { Entry } from '../Entry'
import { ExternalEtymon } from '../ExternalEtymon'
import { FaanJyutColumn } from '../FaanJyutColumn'
import { FaanJyutCellState } from '../FaanJyutCellState'
import { FaanJyutComment } from '../FaanJyutComment'
import { FaanJyutLink } from '../FaanJyutLink'
import { FaanJyutImportBatch } from '../FaanJyutImportBatch'
import { FaanJyutExportBatch } from '../FaanJyutExportBatch'

export interface FaanJyutImportModel {
  new (doc?: Record<string, unknown>): unknown
  schema: {
    indexes(): Array<[IndexKeySpec, IndexOptions]>
  }
}

export interface FaanJyutImportCollection {
  collection: string
  model: FaanJyutImportModel
  /** NDJSON 文件基名（無則為純 DB 集合，如 faanjyut_import_batches） */
  ndjsonFile?: string
}

export interface FaanJyutDeclaredIndexSpec {
  key: Record<string, 1 | -1 | 'text' | '2d' | '2dsphere' | 'hashed'>
  options?: {
    unique?: boolean
    sparse?: boolean
    partialFilterExpression?: Record<string, unknown>
    expireAfterSeconds?: number
  }
}

export interface FaanJyutCollabCollection {
  collection: string
  indexes: FaanJyutDeclaredIndexSpec[]
}

export type FaanJyutIndexedCollection = FaanJyutImportCollection | FaanJyutCollabCollection

/** 導入涉及的 7 個 collection（與 ImportDataContract.md §2 的 7 類 NDJSON 一一對應） */
export const FAANJYUT_IMPORT_COLLECTIONS: FaanJyutImportCollection[] = [
  { collection: 'lexemes', model: Lexeme, ndjsonFile: 'lexemes.ndjson' },
  { collection: 'entries', model: Entry, ndjsonFile: 'entries.ndjson' },
  { collection: 'external_etymons', model: ExternalEtymon, ndjsonFile: 'external_etymons.ndjson' },
  { collection: 'faanjyut_columns', model: FaanJyutColumn, ndjsonFile: 'columns.ndjson' },
  { collection: 'faanjyut_cell_states', model: FaanJyutCellState, ndjsonFile: 'cell_states.ndjson' },
  { collection: 'faanjyut_comments', model: FaanJyutComment, ndjsonFile: 'comments.ndjson' },
  { collection: 'faanjyut_links', model: FaanJyutLink, ndjsonFile: 'links.ndjson' }
]

export function modelForCollection(collection: string): FaanJyutImportModel | undefined {
  return FAANJYUT_IMPORT_COLLECTIONS.find((c) => c.collection === collection)?.model
}

/** 無 NDJSON 對應的輔助 collection（P2 引入導入批次、P5 引入導出批次）：僅參與索引計劃/遷移，不參與契約校驗與衝突檢查 */
export const FAANJYUT_AUX_COLLECTIONS: FaanJyutImportCollection[] = [
  { collection: 'faanjyut_import_batches', model: FaanJyutImportBatch },
  { collection: 'faanjyut_export_batches', model: FaanJyutExportBatch }
]

/** 8 個泛粵協作集合與其聲明式索引（唯一索引、TTL 過期索引、歷史查詢索引） */
export const FAANJYUT_COLLAB_COLLECTIONS: FaanJyutCollabCollection[] = [
  {
    collection: 'faanjyut_leases',
    indexes: [
      { key: { lexemeId: 1, columnId: 1 }, options: { unique: true } },
      { key: { expiresAt: 1 }, options: { expireAfterSeconds: 0 } },
      { key: { userId: 1, sessionId: 1 } }
    ]
  },
  {
    collection: 'faanjyut_mutations',
    indexes: [
      { key: { userId: 1, mutationId: 1 }, options: { unique: true } },
      { key: { createdAt: 1 }, options: { expireAfterSeconds: 7 * 24 * 60 * 60 } }
    ]
  },
  {
    collection: 'faanjyut_presence',
    indexes: [
      { key: { userId: 1, sessionId: 1 }, options: { unique: true } },
      { key: { expiresAt: 1 }, options: { expireAfterSeconds: 0 } }
    ]
  },
  {
    collection: 'faanjyut_events',
    indexes: [
      { key: { expiresAt: 1 }, options: { expireAfterSeconds: 0 } }
    ]
  },
  {
    collection: 'faanjyut_cell_history',
    indexes: [
      { key: { lexemeId: 1, columnId: 1, createdAt: -1 } },
      { key: { createdAt: -1 } }
    ]
  },
  {
    collection: 'faanjyut_row_history',
    indexes: [
      { key: { sourceId: 1, action: 1, createdAt: -1 } },
      { key: { targetId: 1, createdAt: -1 } }
    ]
  },
  {
    collection: 'faanjyut_row_gates',
    indexes: []
  },
  {
    collection: 'faanjyut_counters',
    indexes: []
  }
]

/** 索引計劃/遷移管理的全部 collection（7 個導入 collection + 2 個批次 collection + 8 個協作 collection） */
export const FAANJYUT_INDEXED_COLLECTIONS: FaanJyutIndexedCollection[] = [
  ...FAANJYUT_IMPORT_COLLECTIONS,
  ...FAANJYUT_AUX_COLLECTIONS,
  ...FAANJYUT_COLLAB_COLLECTIONS
]
