#!/usr/bin/env tsx
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { parseArgs } from 'node:util'
import mongoose from 'mongoose'
import { FAANJYUT_METADATA_FIELDS } from '../shared/faanjyut-collaboration'
import { applyIndexPlan, readIndexPlan } from './faanjyut-indexes'
import { canonicalKey } from '../server/utils/faanjyut/index-plan'

const { values: args } = parseArgs({ options: {
  'dry-run': { type: 'boolean' }, apply: { type: 'boolean' },
  environment: { type: 'string' }, backup: { type: 'string' },
  'confirm-db': { type: 'string' }, 'confirm-production': { type: 'boolean' },
  help: { type: 'boolean' },
} })
if (args.help) {
  console.log('npm run db:migrate -- --environment local|staging|production [--dry-run | --apply --backup <新目錄> --confirm-db <庫名> [--confirm-production]]')
  process.exit(0)
}
const uri = process.env.FAANJYUT_MONGODB_URI
const database = process.env.FAANJYUT_DB_NAME
if (!uri || !database) throw new Error('請指定 FAANJYUT_MONGODB_URI 和 FAANJYUT_DB_NAME')
if (!['local', 'staging', 'production'].includes(args.environment ?? '')) throw new Error('請指定 --environment')
if (args.apply) {
  if (args['dry-run'] || args['confirm-db'] !== database || !args.backup) throw new Error('寫入需提供 --confirm-db 及新的 --backup 目錄，並移除 --dry-run')
  if (args.environment === 'production' && !args['confirm-production']) throw new Error('正式升級需加 --confirm-production')
}

// 只撤銷舊模型的四個普通索引。保留自訂索引及匯入批次回退索引。
const retired = new Set(['lexemeId_1', 'source.sourceRow_1_source.sourceColumn_1', 'projection.entryId_1', 'editedAfterImport_1'])
const activated: Record<string, string> = { I: '標', J: '訓', DM: '音', DN: '參考義' }
const anchors: Record<string, string> = { A: '綜', K: '繁', CZ: '釋義', DD: '語法', DR: '孖胎潛在', DS: '導向' }

async function planUpgrade(db: mongoose.mongo.Db) {
  const batch = await db.collection('faanjyut_import_batches').findOne(
    { sourceBook: 'faanjyut', status: 'completed' }, { sort: { startedAt: -1 } })
  if (!batch) throw new Error('找不到已完成的泛粵匯入批次，請核對資料庫')
  const columns = await db.collection('faanjyut_columns').find({ sourceBook: 'faanjyut' }).toArray()
  const byLetter = new Map(columns.map(c => [c.sourceColumnLetter, c]))
  for (const [letter, name] of Object.entries({ ...anchors, ...activated })) {
    if (byLetter.get(letter)?.sourceColumn !== name) throw new Error('原表列與已知欄位不符，請核對 ' + letter + ' ' + name)
  }
  const columnUpdates = []
  for (const col of columns) {
    const letter = col.sourceColumnLetter
    const key = FAANJYUT_METADATA_FIELDS[letter]
    if (!key) continue
    const changes: Record<string, string> = {}
    if (activated[letter] && col.sourceRole === 'skipped' && col.status === 'inactive' && !col.updatedBy) {
      Object.assign(changes, { sourceRole: 'meta', status: 'active' })
    }
    if (col.sourceRole !== 'meta' && !changes.sourceRole) continue
    if (!col.sourceMeta?.metadataKey) changes['sourceMeta.metadataKey'] = key
    if (Object.keys(changes).length) columnUpdates.push({ col, changes })
  }

  const links = await db.collection('faanjyut_links').find({
    createdBy: 'system:faanjyut_import', updatedBy: { $exists: false },
    $or: [
      { 'source.sourceColumn': '導向', rawSource: { $in: ['DR', 'DS'] } },
      { 'source.sourceColumn': '孖胎潛在', rawSource: 'DQ' },
    ],
  }).toArray()
  const linkUpdates = links.filter(l => l.rawSource !== 'DS')
  const redirects = new Map<string, string>()
  for (const link of links) {
    if (link.source.sourceColumn === '導向' && link.rawValue) redirects.set(link.fromLexemeId, link.rawValue)
  }
  const protectedRows = await db.collection('faanjyut_cell_states').distinct('lexemeId', { columnId: byLetter.get('DS')!.id })
  for (const id of protectedRows) redirects.delete(id)
  const redirectRows = await db.collection('lexemes').find({
    id: { $in: [...redirects.keys()] }, 'meta.sourceBook': 'faanjyut',
    'meta.redirect': { $exists: false }, 'meta.editedAfterImport': { $ne: true },
  }).project({ id: 1 }).toArray()

  const indexes = await readIndexPlan()
  indexes.drop = indexes.drop.filter(i => i.collection === 'faanjyut_cell_states' && i.name &&
    retired.has(i.name) && canonicalKey(i.key) === i.name && !i.options.unique && !i.options.sparse && !i.options.partialFilterExpression)
  const report = {
    database: db.databaseName, batchId: batch.batchId, workbook: batch.source?.sourceWorkbook,
    skippedSourceRows: batch.counts?.skippedRows, columns: columnUpdates.map(c => c.col.sourceColumnLetter),
    links: linkUpdates.length, redirects: redirectRows.length,
    create: indexes.create, drop: indexes.drop,
    missingSource: '原匯入跳過的行及未保存原文的欄位須另行核對，升級不推測內容',
  }
  return { columnUpdates, linkUpdates, redirectRows, redirects, indexes, report }
}

await mongoose.connect(uri, { autoIndex: false, autoCreate: false })
try {
  const db = mongoose.connection.db!
  if (db.databaseName !== database) throw new Error('URI 中的庫名與 FAANJYUT_DB_NAME 不一致')
  const hello = await db.admin().command({ hello: 1 })
  if (!hello.setName && hello.msg !== 'isdbgrid') throw new Error('協作寫入需要 MongoDB 副本集或分片叢集')
  const plan = await planUpgrade(db)
  console.log(JSON.stringify({ mode: args.apply ? 'apply' : 'dry-run', ...plan.report }, null, 2))
  if (args.apply && args.backup) {
    const { columnUpdates, linkUpdates, redirectRows, redirects, indexes } = plan
    mkdirSync(args.backup, { mode: 0o700 })
    const snapshot = {
      report: plan.report, indexes: indexes.existing, columns: columnUpdates.map(c => c.col),
      links: linkUpdates, redirectRows,
    }
    writeFileSync(join(args.backup, 'before.json'), mongoose.mongo.BSON.EJSON.stringify(snapshot, { relaxed: false }), { flag: 'wx', mode: 0o600 })
    await applyIndexPlan(indexes)
    await mongoose.connection.transaction(async session => {
      if (columnUpdates.length) await db.collection('faanjyut_columns').bulkWrite(columnUpdates.map(({ col, changes }) => ({
        updateOne: { filter: { _id: col._id }, update: { $set: changes } },
      })), { session })
      if (linkUpdates.length) await db.collection('faanjyut_links').bulkWrite(linkUpdates.map(link => ({
        updateOne: { filter: { _id: link._id }, update: { $set: { rawSource: link.rawSource === 'DR' ? 'DS' : 'DR' } } },
      })), { session })
      if (redirectRows.length) await db.collection('lexemes').bulkWrite(redirectRows.map(row => ({
        updateOne: { filter: { _id: row._id, 'meta.redirect': { $exists: false } }, update: { $set: { 'meta.redirect': redirects.get(row.id) } } },
      })), { session })
    })
    const remaining = (await planUpgrade(db)).report
    if (remaining.columns.length || remaining.links || remaining.redirects || remaining.create.length || remaining.drop.length)
      throw new Error('升級後仍有待處理項目，請重新預演')
    writeFileSync(join(args.backup, 'completed.json'), JSON.stringify(plan.report, null, 2), { flag: 'wx' })
    console.log('資料及索引升級完成，複檢無待處理項目')
  }
} finally { await mongoose.disconnect() }
