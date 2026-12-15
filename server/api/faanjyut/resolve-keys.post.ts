import { z } from 'zod'
import { FAANJYUT_SOURCE_BOOK } from '../../../shared/faanjyut'
import { Lexeme } from '../../utils/Lexeme'
import { parseFaanjyutInput } from '../../utils/faanjyut/http'

const Body = z.object({ keys: z.array(z.string().min(1).max(256)).min(1).max(200) })

export default defineEventHandler(async (event) => {
  if (!event.context.auth) throw createError({ statusCode: 401, message: '請先登錄' })
  const { keys } = parseFaanjyutInput(Body, await readBody(event))
  await connectDB()
  const rows = await Lexeme.find({
    'meta.sourceBook': FAANJYUT_SOURCE_BOOK,
    'meta.sourceKey': { $in: keys },
  }).select('id meta.sourceKey meta.representativeChar status.publicationStatus').lean()
  const active = new Map<string, typeof rows>()
  const archived = new Set<string>()
  for (const row of rows) {
    const key = row.meta!.sourceKey!
    if (row.status?.publicationStatus === 'archived') archived.add(key)
    else {
      if (!active.has(key)) active.set(key, [])
      active.get(key)!.push(row)
    }
  }
  const data = keys.map(key => {
    const matches = active.get(key)
    if (!matches) return { key, reason: archived.has(key) ? '已移至回收站' : '找不到詞條' }
    if (matches.length !== 1) return { key, reason: '字表中有多個同鍵詞條' }
    const row = matches[0]!
    const head = row.meta?.representativeChar
    return { key, lexemeId: row.id, headword: head?.display || head?.raw || '' }
  })
  return { success: true, data }
})
