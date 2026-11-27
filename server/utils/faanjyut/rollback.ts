/**
 * 回滾（ImportDataContract.md §9；ImplementationPlan P2）。
 *
 * 先以原子鎖將批次從 completed/failed/interrupted 轉入 rolling_back，防併發雙重回滾；
 * 再按寫入順序的反向（ROLLBACK_ORDER）刪除帶 batchId 的業務文檔，成功標 rolled_back，
 * 中途失敗標 failed 以便重試。
 */
import { COLLECTION_BATCH_ID_PATH, ROLLBACK_ORDER } from './write-import'

export interface RollbackLockResult {
  ok: true
  previousStatus: string
}

export interface RollbackLockDenied {
  ok: false
  status: string | null
}

/** 回滾所需的 DB 接口（真實/測試可注入） */
export interface RollbackDb {
  getImportBatch(batchId: string): Promise<Record<string, unknown> | null>
  acquireRollbackLock(batchId: string): Promise<RollbackLockResult | RollbackLockDenied>
  countByBatchId(collection: string, batchIdPath: string, batchId: string): Promise<number>
  deleteByBatchId(collection: string, batchIdPath: string, batchId: string): Promise<number>
  updateImportBatch(batchId: string, set: Record<string, unknown>): Promise<void>
}

export interface RollbackResult {
  batchId: string
  status: 'rolled_back'
  countsBefore: Record<string, number>
  deleted: Record<string, number>
  countsAfter: Record<string, number>
  startedAt: string
  completedAt: string
}

/**
 * 執行回滾。批次不存在、狀態不允許（running/rolling_back/rolled_back）時拋錯，不刪任何文檔。
 */
export async function runRollback(db: RollbackDb, batchId: string): Promise<RollbackResult> {
  const lock = await db.acquireRollbackLock(batchId)
  if (!lock.ok) {
    if (lock.status === null) {
      throw new Error(`ImportBatch 不存在：${batchId}`)
    }
    throw new Error(`ImportBatch ${batchId} 狀態為 '${lock.status}'，僅 completed/failed/interrupted 可回滾；未刪除任何文檔`)
  }

  const startedAt = new Date()
  const countsBefore: Record<string, number> = {}
  const deleted: Record<string, number> = {}
  const countsAfter: Record<string, number> = {}

  try {
    for (const collection of ROLLBACK_ORDER) {
      const batchIdPath = COLLECTION_BATCH_ID_PATH[collection]!
      countsBefore[collection] = await db.countByBatchId(collection, batchIdPath, batchId)
    }
    for (const collection of ROLLBACK_ORDER) {
      const batchIdPath = COLLECTION_BATCH_ID_PATH[collection]!
      deleted[collection] = await db.deleteByBatchId(collection, batchIdPath, batchId)
    }
    for (const collection of ROLLBACK_ORDER) {
      const batchIdPath = COLLECTION_BATCH_ID_PATH[collection]!
      countsAfter[collection] = await db.countByBatchId(collection, batchIdPath, batchId)
    }
  } catch (error) {
    await db.updateImportBatch(batchId, {
      status: 'failed',
      failedAt: new Date(),
      error: `回滾中斷：${error instanceof Error ? error.message : String(error)}`
    })
    throw error
  }

  const completedAt = new Date()
  await db.updateImportBatch(batchId, {
    status: 'rolled_back',
    rolledBackAt: completedAt,
    rollbackCounts: { before: countsBefore, after: countsAfter }
  })

  return {
    batchId,
    status: 'rolled_back',
    countsBefore,
    deleted,
    countsAfter,
    startedAt: startedAt.toISOString(),
    completedAt: completedAt.toISOString()
  }
}
