#!/usr/bin/env tsx
import { createReadStream, createWriteStream, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { once } from 'node:events'
import { createInterface } from 'node:readline'
import { join } from 'node:path'
import mongoose from 'mongoose'
import { cellStateId } from '../server/utils/faanjyut/stable-id'
import { validateExportPackage } from '../server/utils/faanjyut/import-contract'

const collections = ['lexemes', 'entries', 'external_etymons', 'faanjyut_columns', 'faanjyut_cell_states', 'faanjyut_comments', 'faanjyut_links']
const backupCollections = [...collections, 'faanjyut_row_gates', 'faanjyut_row_history', 'faanjyut_cell_history', 'faanjyut_leases', 'faanjyut_mutations', 'faanjyut_presence', 'faanjyut_events', 'faanjyut_import_batches', 'faanjyut_export_batches', 'edit_histories']
const files: Record<string, string> = { lexemes: 'lexemes.ndjson', entries: 'entries.ndjson', external_etymons: 'external_etymons.ndjson', faanjyut_columns: 'columns.ndjson', faanjyut_cell_states: 'cell_states.ndjson', faanjyut_comments: 'comments.ndjson', faanjyut_links: 'links.ndjson' }
const args = process.argv.slice(2)
const option = (name: string) => { const i = args.indexOf(name); return i < 0 ? undefined : args[i + 1] }
const input = option('--input')
const backup = option('--backup')
const apply = args.includes('--apply')
if (!input || (apply && !backup) || args.includes('--help')) {
  console.log('用法：npx tsx scripts/upgrade-faanjyut.ts --input <導出目錄> [--apply --backup <新備份目錄> --confirm-db <資料庫名>]')
  process.exit(args.includes('--help') ? 0 : 1)
}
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
  const validation = await validateExportPackage(input!, 'local')
  if (validation.blockers.length) throw new Error(`匯出資料校驗失敗：${JSON.stringify(validation.blockers.slice(0, 10))}`)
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
    writeFileSync(join(backup!, 'manifest.json'), JSON.stringify({ database: db.databaseName, createdAt: new Date().toISOString(), counts }, null, 2), { flag: 'wx' })
  }
  const existingColumns = await db.collection('faanjyut_columns').find({ sourceBook: 'faanjyut' }).toArray()
  const byPosition = new Map(existingColumns.map(c => [`${c.sourceSheet}:${c.sourceColumnIndex}`, c]))
  const columnIds = new Map<string, string>()
  const cellIds = new Map<string, string>()
  const totals: Record<string, { incoming: number; existing: number; inserted: number; updated: number }> = {}
  for (const name of collections) {
    const coll = db.collection(name)
    const summary = totals[name] = { incoming: 0, existing: 0, inserted: 0, updated: 0 }
    let batch: any[] = []
    const flush = async () => {
      if (!batch.length) return
      if (name === 'faanjyut_columns') {
        for (const doc of batch) {
          const old = byPosition.get(`${doc.sourceSheet}:${doc.sourceColumnIndex}`)
          columnIds.set(doc.id, old?.id || doc.id)
          if (old) {
            summary.existing++
            const metadata = { sourceRole: doc.sourceRole, projectionTarget: doc.projectionTarget, status: doc.status, 'sourceMeta.metadataKey': doc.sourceMeta?.metadataKey || null }
            if (!old.updatedBy || old.updatedBy === 'system:faanjyut_import') Object.assign(metadata, { label: doc.label, style: doc.style || {} })
            if (apply) await coll.updateOne({ _id: old._id }, { $set: metadata })
            summary.updated++
          } else {
            if (apply) await coll.insertOne({ ...doc, createdAt: new Date(), updatedAt: new Date() })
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
        for (const doc of batch) {
          const old = oldById.get(doc.id)
          const entry = entriesById.get(old?.projection?.entryId || doc.projection?.entryId)
          if (!old) {
            if (entry?.meta?.editedAfterImport) {
              doc.raw = Array.isArray(entry.phonetic?.original) ? entry.phonetic.original.join('; ') : entry.phonetic?.original || ''
              doc.editedAfterImport = true
              if (doc.raw !== '_') delete doc.status?.flags?.explicitlyAbsent
            }
            summary.inserted++; ops.push({ insertOne: { document: { ...doc, createdAt: new Date(), updatedAt: new Date() } } }); continue
          }
          summary.existing++
          if (name === 'faanjyut_cell_states' && !old.editedAfterImport && !old.raw && doc.raw && !old.status?.flags?.explicitlyCleared) {
            const raw = entry?.meta?.editedAfterImport ? (Array.isArray(entry.phonetic?.original) ? entry.phonetic.original.join('; ') : entry.phonetic?.original) : doc.raw
            if (raw) {
              ops.push({ updateOne: { filter: { _id: old._id, editedAfterImport: false, $or: [{ raw: { $exists: false } }, { raw: '' }] }, update: { $set: { raw, rawOriginal: doc.raw } } } })
              summary.updated++
            }
          }
        }
        if (apply && ops.length) await coll.bulkWrite(ops, { ordered: true })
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
    await db.collection('faanjyut_leases').createIndex({ lexemeId: 1, columnId: 1 }, { unique: true })
    await db.collection('faanjyut_leases').createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 })
    await db.collection('faanjyut_mutations').createIndex({ userId: 1, mutationId: 1 }, { unique: true })
    await db.collection('faanjyut_presence').createIndex({ userId: 1, sessionId: 1 }, { unique: true })
    await db.collection('faanjyut_presence').createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 })
    await db.collection('faanjyut_events').createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 })
    await db.collection('faanjyut_cell_history').createIndex({ lexemeId: 1, columnId: 1, createdAt: -1 })
    await db.collection('faanjyut_row_history').createIndex({ sourceId: 1, action: 1, createdAt: -1 })
  }
  const result = { mode: apply ? 'apply' : 'dry-run', database: db.databaseName, sourceFileSha256: manifest.sourceFileSha256, totals }
  console.log(JSON.stringify(result, null, 2))
  if (apply) writeFileSync(join(backup!, 'upgrade-summary.json'), JSON.stringify(result, null, 2), { flag: 'wx' })
} finally { await mongoose.disconnect() }
