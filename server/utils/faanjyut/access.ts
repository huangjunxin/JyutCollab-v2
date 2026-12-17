import mongoose, { type ClientSession } from 'mongoose'
import { resolveAccess, type AccessOverrides } from '../../../shared/faanjyut-access'

export function permissionRecords() {
  return mongoose.connection.db!.collection<AccessOverrides & { _id: string }>('faanjyut_permissions')
}
export async function sheetAccess(user: { role: string; id: string }) {
  const role = 'role:' + user.role
  const records = await permissionRecords().find({ _id: { $in: [role, user.id] } }).toArray()
  return resolveAccess(user.role, records.find(r => r._id === role), records.find(r => r._id === user.id))
}

// 只允許撤回本人從字表新增的詞條。其他成員撤銷過的修改仍然算參與過。
export async function withdrawable(rows: { id: string; meta?: { sourceKey?: string; createdBy?: string } }[], userId: string, session?: ClientSession) {
  const ids = rows.filter(r => r.meta?.createdBy === userId && r.meta.sourceKey?.startsWith('JC-')).map(r => r.id)
  const result = new Set(ids)
  if (!ids.length) return result
  const db = mongoose.connection.db!
  const lexemeId = { $in: ids }
  const other = { $ne: userId }
  const cells = await db.collection('faanjyut_cell_history').distinct('lexemeId', { lexemeId, userId: other }, { session })
  const comments = await db.collection('faanjyut_comments').distinct('lexemeId', { lexemeId, authorId: other }, { session })
  for (const id of [...cells, ...comments]) result.delete(id)
  const history = await db.collection('faanjyut_row_history').find({
    $or: [{ sourceId: lexemeId, userId: other }, { targetId: lexemeId }],
  }, { session, projection: { sourceId: 1, targetId: 1, userId: 1 } }).toArray()
  for (const h of history) {
    if (h.userId !== userId) result.delete(h.sourceId)
    result.delete(h.targetId)
  }
  return result
}
