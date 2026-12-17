import { z } from 'zod'
import { FaanJyutColumn } from '../../utils/FaanJyutColumn'
import { FAANJYUT_SOURCE_BOOK } from '../../../shared/faanjyut'
import { parseFaanjyutInput } from '../../utils/faanjyut/http'
import { compileColumnPattern, searchRows } from '../../utils/faanjyut/column-search'
import { workspaceCanEdit } from '../../utils/faanjyut/workspace'

const Body = z.object({
  ids: z.array(z.string().min(1).max(128)).min(1).max(30000),
  columns: z.array(z.string().min(1).max(128)).min(1).max(32),
  term: z.string().min(1).max(100),
  replacement: z.string().max(5000),
  regex: z.boolean(),
  caseSensitive: z.boolean(),
})

// 預覽不寫入。確認時使用批量編輯的版本、權限和義項檢查。
export default defineEventHandler(async event => {
  const user = event.context.auth
  if (!user) throw createError({ statusCode: 401, message: '請先登錄' })
  const body = parseFaanjyutInput(Body, await readBody(event))
  const pattern = compileColumnPattern(body.term, body.regex, body.caseSensitive)
  await connectDB()
  const columns = await FaanJyutColumn.find({
    id: { $in: body.columns }, status: 'active', sourceBook: FAANJYUT_SOURCE_BOOK,
  }).select('id sourceRole sourceColumnLetter dialectId status').lean()
  if (columns.length !== body.columns.length || columns.some(c =>
    !workspaceCanEdit(c, user) || ['DI', 'DJ', 'DK'].includes(c.sourceColumnLetter ?? ''))) {
    throw createError({ statusCode: 403, message: '請重新選擇可替換的列' })
  }
  const changes = []
  for await (const row of searchRows([...new Set(body.ids)], columns)) {
    for (const { id: columnId } of columns) {
      const cell = row.cells[columnId]!
      if (cell.state === 'null') continue
      const before = cell.state === 'absent' ? '_' : cell.raw!
      const matcher = pattern.matcher(before)
      if (!matcher.find()) continue
      let value: string
      try {
        value = pattern.matcher(before).replaceAll(body.regex ? body.replacement : () => body.replacement).trim()
      } catch {
        throw createError({ statusCode: 400, message: '替換內容中的捕獲組引用無效' })
      }
      if (before !== value) changes.push({
        lexemeId: row.id, columnId, before, value, baseVersion: cell.version ?? 0,
      })
    }
  }
  return { success: true, data: changes }
})
