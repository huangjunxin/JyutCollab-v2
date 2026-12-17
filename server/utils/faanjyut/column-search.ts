import { RE2JS } from 're2js'
import type { ColumnFilterRule, FilterGroup } from '../../../shared/faanjyut-filter'
import { FAANJYUT_SOURCE_BOOK } from '../../../shared/faanjyut'
import { Lexeme } from '../Lexeme'
import { Entry } from '../Entry'
import { FaanJyutCellState } from '../FaanJyutCellState'
import { pivotMatrix, type MatrixRow, type MatrixValueColumn } from './matrix'
import { projectedColumns, buildCellStateMap } from './cell-index'

export function compileColumnPattern(text: string, regex: boolean, caseSensitive = false) {
  try {
    return RE2JS.compile(regex ? text : RE2JS.quote(text), caseSensitive ? 0 : RE2JS.CASE_INSENSITIVE)
  } catch {
    throw createError({ statusCode: 400, message: '正則表達式格式錯誤，請檢查「' + text + '」' })
  }
}

// 只讀取目標列，分批按與表格相同的規則合併資料、讀音和清空記錄。
export async function* searchRows(ids: string[], columns: MatrixValueColumn[]) {
  const fields = projectedColumns(columns).map(field => 'meta.' + field.path)
  const projection = ['id', 'meta.sourceKey', 'meta.commonCharCandidates', ...fields].join(' ')
  const dialects = columns.filter(c => c.sourceRole === 'domestic').map(c => c.dialectId!)
  const size = Math.min(3000, Math.ceil(16000 / columns.length))
  for (let start = 0; start < ids.length; start += size) {
    const lexemeId = { $in: ids.slice(start, start + size) }
    const [lexemes, cells, entries] = await Promise.all([
      Lexeme.find({ id: lexemeId, 'meta.sourceBook': FAANJYUT_SOURCE_BOOK, 'status.publicationStatus': { $ne: 'archived' } }).select(projection).lean(),
      FaanJyutCellState.find({ lexemeId, columnId: { $in: columns.map(c => c.id) } }).select('lexemeId columnId raw status.flags version').lean(),
      dialects.length ? Entry.find({ lexemeId, sourceBook: FAANJYUT_SOURCE_BOOK, 'dialect.name': { $in: dialects } })
        .select('lexemeId dialect.name phonetic.original').lean() : [],
    ])
    yield* pivotMatrix({ columns, lexemes, cells, entries })
  }
}

export async function matchingRows(ids: string[], columns: MatrixValueColumn[], root: FilterGroup) {
  const used = new Set<string>()
  let needsText = false
  type Test = (id: string, cells?: MatrixRow['cells']) => boolean
  const compile = (rule: ColumnFilterRule): Test => {
    if ('rules' in rule) {
      const tests = rule.rules.map(compile)
      const method = rule.logic === 'and' ? 'every' : 'some'
      return (id, cells) => tests[method](test => test(id, cells)) !== !!rule.not
    }
    rule.ids.forEach(id => used.add(id))
    const pattern = rule.state === 'regex' || rule.state === 'contains'
      ? compileColumnPattern(rule.text!, rule.state === 'regex') : null
    if (pattern) needsText = true
    return (id, cells) => rule.ids[rule.all ? 'every' : 'some'](columnId => {
      const cell = cells?.[columnId]
      const state = cell?.state ?? states?.get(id)?.get(columnId) ?? 'null'
      if (!pattern) return state === rule.state
      return state !== 'null' && pattern.matcher(state === 'absent' ? '_' : cell?.raw ?? '').find()
    }) !== !!rule.not
  }
  const test = compile(root)
  const targets = columns.filter(c => used.has(c.id))
  if (targets.length !== used.size) throw createError({ statusCode: 400, message: '篩選列已變更，請重新選擇' })
  const states = needsText ? undefined : await buildCellStateMap(ids, targets)
  if (states) return new Set(ids.filter(id => test(id)))
  const matches = new Set<string>()
  for await (const row of searchRows(ids, targets)) {
    if (test(row.id, row.cells)) matches.add(row.id)
  }
  return matches
}
