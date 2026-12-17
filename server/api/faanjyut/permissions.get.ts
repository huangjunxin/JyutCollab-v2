import { User } from '../../utils/User'
import { permissionRecords } from '../../utils/faanjyut/access'

export default defineEventHandler(async event => {
  if (event.context.auth?.role !== 'admin') throw createError({ statusCode: 403, message: '無權管理字表權限' })
  const [users, records] = await Promise.all([
    User.find({ isActive: true }).select('username displayName role dialectPermissions').sort({ username: 1 }).lean(),
    permissionRecords().find().toArray(),
  ])
  return { success: true, data: {
    users: users.map(u => ({ id: String(u._id), name: u.displayName || u.username, username: u.username,
      role: u.role, dialectPermissions: u.dialectPermissions })),
    records: Object.fromEntries(records.map(({ _id, ...settings }) => [_id, settings])),
  } }
})
