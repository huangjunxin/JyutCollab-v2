#!/usr/bin/env tsx
import { createReadStream, createWriteStream, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { once } from 'node:events'
import { createInterface } from 'node:readline'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import mongoose from 'mongoose'
import { nanoid } from 'nanoid'
import { cellStateId } from '../server/utils/faanjyut/stable-id'
import { validateExportPackage, type Environment } from '../server/utils/faanjyut/import-contract'
import { COLLECTION_BATCH_ID_PATH } from '../server/utils/faanjyut/write-import'
import { FAANJYUT_COLLAB_COLLECTIONS } from '../server/utils/faanjyut/import-models'

const scriptDir = dirname(fileURLToPath(import.meta.url))
const root = resolve(scriptDir, '..')

function loadDotEnv() {
  const envPath = resolve(root, '.env')
  if (!existsSync(envPath)) return
  for (const line of readFileSync(envPath, 'utf8').split(/\r?\n/)) {
    const trimmed = line.trim()
    if (!trimmed || trimmed.startsWith('#')) continue
    const match = trimmed.match(/^([A-Za-z_][A-Za-z0-9_]*)=(.*)$/)
    if (!match || process.env[match[1]] !== undefined) continue
    process.env[match[1]] = match[2].replace(/^['"]|['"]$/g, '')
  }
}

function setPath(doc: Record<string, unknown>, path: string, value: unknown): void {
  const parts = path.split('.')
  let node = doc
  for (let i = 0; i < parts.length - 1; i += 1) {
    const next = node[parts[i]]
    if (typeof next !== 'object' || next === null) node[parts[i]] = {}
    node = node[parts[i]] as Record<string, unknown>
  }
  node[parts[parts.length - 1]] = value
}

loadDotEnv()

const collections = ['lexemes', 'entries', 'external_etymons', 'faanjyut_columns', 'faanjyut_cell_states', 'faanjyut_comments', 'faanjyut_links']
const backupCollections = [...collections, 'faanjyut_row_gates', 'faanjyut_row_history', 'faanjyut_cell_history', 'faanjyut_leases', 'faanjyut_mutations', 'faanjyut_presence', 'faanjyut_events', 'faanjyut_import_batches', 'faanjyut_export_batches', 'edit_histories']
const files: Record<string, string> = { lexemes: 'lexemes.ndjson', entries: 'entries.ndjson', external_etymons: 'external_etymons.ndjson', faanjyut_columns: 'columns.ndjson', faanjyut_cell_states: 'cell_states.ndjson', faanjyut_comments: 'comments.ndjson', faanjyut_links: 'links.ndjson' }
const args = process.argv.slice(2)
const option = (name: string) => { const i = args.indexOf(name); return i < 0 ? undefined : args[i + 1] }
const input = option('--input')
const backup = option('--backup')
const apply = args.includes('--apply')
const environmentArg = option('--environment') ?? 'staging'
const confirmProduction = args.includes('--confirm-production')

if (!input || (apply && !backup) || args.includes('--help')) {
  console.log('用法：npx tsx scripts/upgrade-faanjyut.ts --input <導出目錄> [--environment local|staging|production] [--apply --backup <新備份目錄> --confirm-db <資料庫名> [--confirm-production]]')
  process.exit(args.includes('--help') ? 0 : 1)
}
if (!['local', 'staging', 'production'].includes(environmentArg)) {
  console.error(`錯誤：--environment 只接受 local|staging|production，實際 '${environmentArg}'`)
  process.exit(1)
}
if (apply && environmentArg === 'production' && !confirmProduction) {
  console.error('錯誤：--environment production 且 --apply 必須額外提供 --confirm-production')
  process.exit(1)
}
const environment = environmentArg as Environment

const uri = process.env.FAANJYUT_MONGODB_URI || process.env.MONGODB_URI
if (!uri) throw new Error('請設置 FAANJYUT_MONGODB_URI 或 MONGODB_URI')
await mongoose.connect(uri, { autoIndex: false, autoCreate: false, dbName: process.env.FAANJYUT_DB_NAME || undefined })
try {
  const db = mongoose.connection.db!
  if (apply && option('--confirm-db') !== db.databaseName) throw new Error('--confirm-db 必須與資料庫名一致')
  const manifest = JSON.parse(readFileSync(join(input!, 'import_manifest.json'), 'utf8'))
  if (manifest.sourceBook !== 'faanjyut') throw new Error('導出資料來源不符')
  for (const file of Object.values(files)) {
    const hash = createHash('sha256')
    for await (const chunk of createReadStream(join(input!, file))) hash.update(chunk as Buffer)
    if (hash.digest('hex') !== manifest.files?.[file]?.sha256) throw new Error(`${file} 校驗失敗`)
  }
  const validation = await validateExportPackage(input!, environment)
  if (validation.blockers.length) throw new Error(`匯出資料校驗失敗：${JSON.stringify(validation.blockers.slice(0, 10))}`)

  const batchId = apply ? `fjb_${nanoid(16)}` : null
  const startedAt = new Date()
  if (apply) {
    mkdirSync(backup!, { recursive: false })
    const counts: Record<string, number> = {}
    for (const name of backupCollections) {
      const stream = createWriteStream(join(backup!, `${name}.ndjson`), { flags: 'wx' })
      counts[name] = 0
      for await (const doc of db.collection(name).find({})) {
        if (!stream.write(mongoose.mongo.BSON.EJSON.stringify(doc, { relaxed: false }) + '\n')) await once(stream, 'drain')
        counts[name]++
      }
      stream.end()
      await once(stream, 'finish')
    }
    writeFileSync(join(backup!, 'manifest.json'), JSON.stringify({ database: db.databaseName, createdAt: startedAt.toISOString(), counts }, null, 2), { flag: 'wx' })

    await db.collection('faanjyut_import_batches').insertOne({
      batchId,
      schemaVersion: 1,
      baselineLevel: validation.manifest.baselineLevel,
      createdBy: 'system:faanjyut_upgrade',
      sourceBook: validation.manifest.sourceBook,
      sourceSheet: validation.manifest.sourceSheet,
      sourceExportedAt: validation.manifest.sourceExportedAt ? new Date(validation.manifest.sourceExportedAt) : undefined,
      mode: 'final_cutover',
      environment,
      status: 'running',
      source: {
        sourceWorkbook: validation.manifest.sourceWorkbook,
        sourceFileSha256: validation.manifest.sourceFileSha256,
        manifestSha256: validation.manifestSha256
      },
      reportDir: backup,
      bulkSize: 500,
      counts: { written: {} },
      startedAt,
      createdAt: startedAt,
      updatedAt: startedAt
    })
  }

  const existingColumns = await db.collection('faanjyut_columns').find({ sourceBook: 'faanjyut' }).toArray()
  const byPosition = new Map(existingColumns.map(c => [`${c.sourceSheet}\x1f${c.sourceColumnIndex}`, c]))
  const columnIds = new Map<string, string>()
  const cellIds = new Map<string, string>()
  const totals: Record<string, { incoming: number; existing: number; inserted: number; updated: number }> = {}
  const writtenCounts: Record<string, number> = {}

  try {
    for (const name of collections) {
      const coll = db.collection(name)
      const batchIdPath = COLLECTION_BATCH_ID_PATH[name]
      const summary = totals[name] = { incoming: 0, existing: 0, inserted: 0, updated: 0 }
      writtenCounts[name] = 0
      let batch: any[] = []
      const flush = async () => {
        if (!batch.length) return
        if (name === 'faanjyut_columns') {
          for (const doc of batch) {
            const old = byPosition.get(`${doc.sourceSheet}\x1f${doc.sourceColumnIndex}`)
            columnIds.set(doc.id, old?.id || doc.id)
            if (old) {
              summary.existing++
              const metadata = { sourceRole: doc.sourceRole, projectionTarget: doc.projectionTarget, status: doc.status, 'sourceMeta.metadataKey': doc.sourceMeta?.metadataKey || null }
              if (!old.updatedBy || old.updatedBy === 'system:faanjyut_import') Object.assign(metadata, { label: doc.label, style: doc.style || {} })
              if (apply) await coll.updateOne({ _id: old._id }, { $set: metadata })
              summary.updated++
            } else {
              const now = new Date()
              const insertDoc = { ...doc, createdAt: now, updatedAt: now }
              if (batchId && batchIdPath) setPath(insertDoc, batchIdPath, batchId)
              if (apply) {
                await coll.insertOne(insertDoc)
                writtenCounts[name]++
              }
              summary.inserted++
            }
          }
        } else {
          if (name === 'faanjyut_cell_states') for (const doc of batch) {
            const originalId = doc.id
            doc.columnId = columnIds.get(doc.columnId) || doc.columnId
            doc.id = cellStateId(doc.lexemeId, doc.columnId)
            if (originalId !== doc.id) cellIds.set(originalId, doc.id)
          }
          if (name === 'faanjyut_comments') for (const doc of batch) {
            if (doc.targetType === 'column') doc.targetId = columnIds.get(doc.targetId) || doc.targetId
            if (doc.targetType === 'cell') doc.targetId = cellIds.get(doc.targetId) || doc.targetId
          }
          if (name === 'faanjyut_links') {
            for (const doc of batch) {
              const oldSource = doc.rawSource === 'DS' ? 'DR' : doc.rawSource === 'DR' ? 'DQ' : null
              if (!oldSource) continue
              const old = await coll.findOne({ fromLexemeId: doc.fromLexemeId, rawSource: oldSource, 'source.sourceColumn': doc.source?.sourceColumn })
              if (old && !await coll.findOne({ id: doc.id })) {
                if (apply) await coll.updateOne({ _id: old._id }, { $set: { id: doc.id, rawSource: doc.rawSource } })
                summary.updated++
                if (!apply) doc.id = old.id
              }
            }
          }
          const oldDocs = await coll.find({ id: { $in: batch.map(d => d.id) } }).toArray()
          const oldById = new Map(oldDocs.map(d => [d.id, d]))
          const entryIds = name === 'faanjyut_cell_states' ? batch.map(d => d.projection?.entryId).filter(Boolean) : []
          const entries = entryIds.length ? await db.collection('entries').find({ id: { $in: entryIds } }).toArray() : []
          const entriesById = new Map(entries.map(e => [e.id, e]))
          const ops: any[] = []
          let batchInserts = 0
          for (const doc of batch) {
            const old = oldById.get(doc.id)
            const entry = entriesById.get(old?.projection?.entryId || doc.projection?.entryId)
            if (!old) {
              if (entry?.meta?.editedAfterImport) {
                doc.raw = Array.isArray(entry.phonetic?.original) ? entry.phonetic.original.join('; ') : entry.phonetic?.original || ''
                doc.editedAfterImport = true
                if (doc.raw !== '_') delete doc.status?.flags?.explicitlyAbsent
              }
              const now = new Date()
              const insertDoc = { ...doc, createdAt: now, updatedAt: now }
              if (batchId && batchIdPath) setPath(insertDoc, batchIdPath, batchId)
              summary.inserted++
              batchInserts++
              ops.push({ insertOne: { document: insertDoc } })
              continue
            }
            summary.existing++
            if (
              name === 'faanjyut_cell_states' &&
              !old.editedAfterImport &&
              !old.raw &&
              doc.raw &&
              !old.status?.flags?.explicitlyCleared &&
              !old.status?.flags?.explicitlyAbsent &&
              !old.status?.flags?.restoredNull
            ) {
              const raw = entry?.meta?.editedAfterImport ? (Array.isArray(entry.phonetic?.original) ? entry.phonetic.original.join('; ') : entry.phonetic?.original) : doc.raw
              if (raw) {
                ops.push({
                  updateOne: {
                    filter: {
                      _id: old._id,
                      editedAfterImport: false,
                      'status.flags.explicitlyCleared': { $ne: true },
                      'status.flags.explicitlyAbsent': { $ne: true },
                      'status.flags.restoredNull': { $ne: true },
                      $or: [{ raw: { $exists: false } }, { raw: '' }]
                    },
                    update: { $set: { raw, rawOriginal: doc.raw } }
                  }
                })
                summary.updated++
              }
            }
          }
          if (apply && ops.length) {
            await coll.bulkWrite(ops, { ordered: true })
            writtenCounts[name] += batchInserts
          }
        }
        batch = []
      }
      for await (const line of createInterface({ input: createReadStream(join(input!, files[name])), crlfDelay: Infinity })) {
        if (!line.trim()) continue
        const doc = JSON.parse(line)
        summary.incoming++
        batch.push(doc)
        if (batch.length >= 500) await flush()
      }
      await flush()
    }

    if (apply) {
      const now = new Date()
      for (const name of collections) {
        await db.collection(name).updateMany({ createdBy: 'system:faanjyut_import', createdAt: { $exists: false } }, { $set: { createdAt: now, updatedAt: now } })
      }
      for (const collab of FAANJYUT_COLLAB_COLLECTIONS) {
        for (const idx of collab.indexes) {
          await db.collection(collab.collection).createIndex(idx.key, idx.options ?? {})
        }
      }
      await db.collection('faanjyut_import_batches').updateOne(
        { batchId },
        { $set: { status: 'completed', completedAt: now, 'counts.written': writtenCounts, updatedAt: now } }
      )
    }
  } catch (err) {
    if (apply && batchId) {
      await db.collection('faanjyut_import_batches').updateOne(
        { batchId },
        {
          $set: {
            status: 'failed',
            failedAt: new Date(),
            error: err instanceof Error ? err.message : String(err),
            'counts.written': writtenCounts,
            updatedAt: new Date()
          }
        }
      )
    }
    throw err
  }

  const result = { mode: apply ? 'apply' : 'dry-run', environment, batchId, database: db.databaseName, sourceFileSha256: manifest.sourceFileSha256, totals }
  console.log(JSON.stringify(result, null, 2))
  if (apply) writeFileSync(join(backup!, 'upgrade-summary.json'), JSON.stringify(result, null, 2), { flag: 'wx' })
} finally { await mongoose.disconnect() }
