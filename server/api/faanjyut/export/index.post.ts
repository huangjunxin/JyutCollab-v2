/**
 * POST /api/faanjyut/export（FaanjyutV1Design §10.2、§12：backup ZIP 流式導出，admin）。
 *
 * 單飛鎖控制（同一時間僅允許一個導出任務）、逾時殭屍任務自動回收與舊包保留上限清理。
 */
import { z } from 'zod'
import { dirname, resolve } from 'node:path'
import { mkdir, unlink } from 'node:fs/promises'
import mongoose from 'mongoose'
import { nanoid } from 'nanoid'
import { FaanJyutExportBatch } from '../../../utils/FaanJyutExportBatch'
import { connectDB } from '../../../utils/db'
import { formatZodErrorToMessage } from '../../../utils/validation'
import { checkWriteFlag } from '../../../utils/faanjyut/cells'
import { adaptMongooseExportDb } from '../../../utils/faanjyut/mongo-db'
import { createArchiverExportOutput } from '../../../utils/faanjyut/export-archiver'
import {
  runBackupExport,
  summarizeExportBatch,
  type ExportOptions,
  type ExportOutput
} from '../../../utils/faanjyut/export-backup'

const ExportBodySchema = z.object({
  includeDrafts: z.boolean().optional(),
  includeAudit: z.boolean().optional(),
  includeStyles: z.boolean().optional()
})

const STALE_EXPORT_MS = 30 * 60 * 1000
const MAX_RETAINED_EXPORT_FILES = 20
const EXPORT_LOCK_ID = 'export_single_flight'

function newExportId(): string {
  return `fjx_${nanoid(16)}`
}

async function recoverStaleExports(artifactsRoot: string, now: Date): Promise<void> {
  const cutoff = new Date(now.getTime() - STALE_EXPORT_MS)
  const stale = await FaanJyutExportBatch.find({
    status: 'running',
    startedAt: { $lt: cutoff }
  }).lean()
  if (stale.length === 0) return

  await FaanJyutExportBatch.updateMany(
    { id: { $in: stale.map((item) => item.id) }, status: 'running' },
    {
      $set: {
        status: 'failed',
        error: '導出任務超時或服務重啟中斷（自動回收）',
        failedAt: now
      }
    }
  )

  for (const item of stale) {
    if (!item.filePath) continue
    await unlink(resolve(artifactsRoot, item.filePath)).catch(() => {})
  }
}

async function pruneOldExportFiles(artifactsRoot: string): Promise<void> {
  const oldBatches = await FaanJyutExportBatch.find({
    status: 'completed',
    filePath: { $exists: true, $ne: '' }
  })
    .sort({ completedAt: -1, createdAt: -1 })
    .skip(MAX_RETAINED_EXPORT_FILES)
    .select('id filePath')
    .lean()
  if (oldBatches.length === 0) return

  for (const batch of oldBatches) {
    if (batch.filePath) {
      await unlink(resolve(artifactsRoot, batch.filePath)).catch(() => {})
    }
  }
  await FaanJyutExportBatch.updateMany(
    { id: { $in: oldBatches.map((b) => b.id) } },
    { $set: { filePath: '' } }
  )
}

async function releaseExportLock(batchId: string): Promise<void> {
  try {
    await mongoose.connection.db
      ?.collection('faanjyut_counters')
      .updateOne(
        { _id: EXPORT_LOCK_ID as any, activeBatchId: batchId },
        { $set: { activeBatchId: null, expiresAt: new Date(0) } }
      )
  } catch (err) {
    console.error('[faanjyut/export] release lock failed:', err)
  }
}

async function runExportInBackground(args: {
  id: string
  filePath: string
  artifactsRoot: string
  options: ExportOptions
}): Promise<void> {
  const { id, filePath, artifactsRoot, options } = args
  let output: ExportOutput | null = null
  try {
    const zipPath = resolve(artifactsRoot, filePath)
    await mkdir(dirname(zipPath), { recursive: true })
    output = createArchiverExportOutput(zipPath)
    const result = await runBackupExport({
      source: adaptMongooseExportDb(mongoose.connection),
      output,
      options,
      exportId: id,
      generatedAt: new Date().toISOString()
    })
    await FaanJyutExportBatch.updateOne(
      { id },
      { $set: { status: 'completed', fileSize: result.fileSize, completedAt: new Date() } }
    )
    await pruneOldExportFiles(artifactsRoot).catch((err) => {
      console.error('[faanjyut/export] prune old files failed:', err)
    })
  } catch (error: any) {
    await output?.abort().catch((abortErr) => {
      console.error('[faanjyut/export] abort cleanup failed:', abortErr)
    })
    const detail = typeof error?.message === 'string' && error.message ? error.message : String(error)
    console.error(`[faanjyut/export] batch ${id} failed:`, detail)
    try {
      await FaanJyutExportBatch.updateOne(
        { id },
        { $set: { status: 'failed', error: detail, failedAt: new Date() } }
      )
    } catch (updateErr) {
      console.error(`[faanjyut/export] failed to mark batch ${id} as failed:`, updateErr)
    }
  } finally {
    await releaseExportLock(id)
  }
}

export default defineEventHandler(async (event) => {
  try {
    if (!event.context.auth) {
      throw createError({ statusCode: 401, message: '請先登錄' })
    }
    if (event.context.auth.role !== 'admin') {
      throw createError({ statusCode: 403, message: '無權執行導出' })
    }

    const flagError = checkWriteFlag(useRuntimeConfig(event))
    if (flagError) {
      throw createError({ statusCode: 503, message: flagError })
    }

    const body = await readBody(event)
    const validated = ExportBodySchema.safeParse(body ?? {})
    if (!validated.success) {
      throw createError({
        statusCode: 400,
        message: formatZodErrorToMessage(validated.error)
      })
    }

    await connectDB()

    const artifactsRoot = useRuntimeConfig(event).faanjyutArtifactsRoot as string
    const now = new Date()
    await recoverStaleExports(artifactsRoot, now)

    const id = newExportId()
    const counters = mongoose.connection.db!.collection<any>('faanjyut_counters')
    try {
      const lock = await counters.findOneAndUpdate(
        {
          _id: EXPORT_LOCK_ID,
          $or: [{ activeBatchId: null }, { activeBatchId: { $exists: false } }, { expiresAt: { $lte: now } }]
        },
        {
          $set: {
            activeBatchId: id,
            expiresAt: new Date(now.getTime() + STALE_EXPORT_MS),
            updatedAt: now
          }
        },
        { upsert: true, returnDocument: 'after' }
      )
      if (!lock || lock.activeBatchId !== id) {
        throw createError({ statusCode: 409, message: '已有正在進行中的導出任務，請稍候再試' })
      }
    } catch (lockErr: any) {
      if (lockErr?.statusCode) throw lockErr
      if (lockErr?.code === 11000) {
        throw createError({ statusCode: 409, message: '已有正在進行中的導出任務，請稍候再試' })
      }
      throw lockErr
    }

    const options: ExportOptions = {
      includeDrafts: validated.data.includeDrafts ?? false,
      includeAudit: validated.data.includeAudit ?? false,
      includeStyles: validated.data.includeStyles ?? false
    }
    const fileName = `faanjyut-backup-${id}.zip`
    const filePath = `export/${id}.zip`

    try {
      await FaanJyutExportBatch.create({
        id,
        fileName,
        options,
        status: 'running',
        filePath,
        createdBy: event.context.auth.id,
        startedAt: now
      })
    } catch (createErr) {
      await releaseExportLock(id)
      throw createErr
    }

    void runExportInBackground({ id, filePath, artifactsRoot, options }).catch((err) => {
      console.error(`[faanjyut/export] unhandled background error for ${id}:`, err)
    })

    const batch = await FaanJyutExportBatch.findOne({ id }).lean()
    return { success: true, data: summarizeExportBatch(batch as never) }
  } catch (error: any) {
    if (error.statusCode) throw error
    console.error('[faanjyut/export] start export error:', error)
    throw createError({ statusCode: 500, message: '啟動導出失敗' })
  }
})
