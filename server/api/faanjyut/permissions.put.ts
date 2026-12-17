import { z } from 'zod'
import { User } from '../../utils/User'
import { permissionRecords } from '../../utils/faanjyut/access'
import { accessLabels } from '../../../shared/faanjyut-access'
import { parseFaanjyutInput } from '../../utils/faanjyut/http'

const Body = z.object({
  id: z.string().regex(/^(role:(admin|reviewer|contributor)|[a-f0-9]{24})$/),
  items: z.record(z.string().refine(key => Object.hasOwn(accessLabels, key)), z.boolean()),
  domestic: z.record(z.string().min(1).max(128).regex(/^[^.$]+$/), z.boolean()),
})
export default defineEventHandler(async event => {
  if (event.context.auth?.role !== 'admin') throw createError({ statusCode: 403, message: '無權管理字表權限' })
  if (useRuntimeConfig(event).faanjyutWriteEnabled !== true) throw createError({ statusCode: 503, message: '字表已暫停寫入' })
  const { id, items, domestic } = parseFaanjyutInput(Body, await readBody(event))
  if (!id.startsWith('role:') && !await User.exists({ _id: id, isActive: true })) {
    throw createError({ statusCode: 404, message: '成員不存在' })
  }
  await permissionRecords().replaceOne({ _id: id }, { items, domestic }, { upsert: true })
  return { success: true }
})
