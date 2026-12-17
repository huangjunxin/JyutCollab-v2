import mongoose from 'mongoose'
import { FAANJYUT_INDEXED_COLLECTIONS } from '../server/utils/faanjyut/import-models'
import {
  computeIndexPlan,
  expectedIndexPlan,
  type IndexPlan,
  type IndexPlanItem,
  type ExistingIndex
} from '../server/utils/faanjyut/index-plan'
import { adaptMongooseDb } from '../server/utils/faanjyut/mongo-db'

export function keyText(item: IndexPlanItem): string {
  const key = Object.entries(item.key).map(([p, d]) => `${p}:${d}`).join(', ')
  const opts = [
    item.options.unique ? 'unique' : '',
    item.options.sparse ? 'sparse' : '',
    item.options.partialFilterExpression ? `partial(${JSON.stringify(item.options.partialFilterExpression)})` : '',
    item.options.expireAfterSeconds !== undefined ? `ttl(${item.options.expireAfterSeconds}s)` : ''
  ].filter(Boolean).join(' ')
  return `${item.collection} {${key}} ${opts}${item.name ? ` (name=${item.name})` : ''}${item.reason === 'plan_b_residue' ? ' [方案B殘留]' : ''}`
}

export async function readIndexPlan(): Promise<IndexPlan> {
  const db = adaptMongooseDb(mongoose.connection)
  const collectionNames = await db.listCollectionNames()

  const existingByCollection: Record<string, ExistingIndex[]> = {}
  for (const { collection } of FAANJYUT_INDEXED_COLLECTIONS) {
    if (!collectionNames.includes(collection)) continue
    const idxs = await db.indexes(collection)
    existingByCollection[collection] = idxs.map((i) => ({
      collection,
      name: i.name,
      key: i.key,
      options: {
        unique: i.unique,
        sparse: i.sparse,
        partialFilterExpression: i.partialFilterExpression,
        expireAfterSeconds: i.expireAfterSeconds
      }
    }))
  }

  const expectedByCollection = expectedIndexPlan(FAANJYUT_INDEXED_COLLECTIONS)
  return computeIndexPlan(existingByCollection, expectedByCollection)
}

export async function applyIndexPlan(plan: IndexPlan): Promise<{ created: IndexPlanItem[]; dropped: IndexPlanItem[] }> {
  const db = mongoose.connection.db
  if (!db) throw new Error('MongoDB 未連接')
  const created: IndexPlanItem[] = []
  const dropped: IndexPlanItem[] = []

  for (const item of plan.create) {
    const options: Record<string, unknown> = {}
    if (item.options.unique) options.unique = true
    if (item.options.sparse) options.sparse = true
    if (item.options.partialFilterExpression) options.partialFilterExpression = item.options.partialFilterExpression
    if (item.options.expireAfterSeconds !== undefined) options.expireAfterSeconds = item.options.expireAfterSeconds
    await db.collection(item.collection).createIndex(item.key as Record<string, number>, options)
    created.push(item)
    console.log(`  [created] ${keyText(item)}`)
  }
  for (const item of plan.drop) {
    if (!item.name) {
      console.log(`  [skip-drop] 無索引名，跳過：${keyText(item)}`)
      continue
    }
    await db.collection(item.collection).dropIndex(item.name)
    dropped.push(item)
    console.log(`  [dropped] ${keyText(item)}`)
  }
  return { created, dropped }
}
