import { parseFaanjyutInput } from '../../utils/faanjyut/http'
import { executeRowAction, RowActionBodySchema } from '../../utils/faanjyut/rows'

export default defineEventHandler(async (event) => {
  const user = event.context.auth
  if (!user) throw createError({ statusCode: 401, message: '請先登錄' })
  if (useRuntimeConfig(event).faanjyutWriteEnabled !== true)
    throw createError({ statusCode: 503, message: '泛粵字表寫入功能未啟用' })
  const body = parseFaanjyutInput(RowActionBodySchema, await readBody(event))
  await connectDB()
  const data = await executeRowAction(body, user)
  return { success: true, data }
})
