import type { CellWrite, WorkspaceRow } from '~/types/faanjyut-workspace'
import { encodeGridText, keyedHeader, parseGridText, readGridRows } from './faanjyutGrid'
import { faanJyutCellInputValue } from './faanjyutFormat'

type ResolvedKey = { key: string; reason?: string; lexemeId?: string; headword?: string }
type Action = '補入' | '覆蓋' | '清空' | '標無此詞'

export interface KeyLine {
  number: number
  key: string
  fields: string[]
  value: string
  reason: string
  current?: string
  head?: string
  position?: number
  targetId?: string
  columnId?: string
  action?: Action
  write?: CellWrite
  selected: boolean
}

export function keyInput(text: string, width: number, header: boolean) {
  const matrix = parseGridText(text)
  if (header) matrix.shift()
  const seen = new Set<string>()
  const duplicates = new Set<string>()
  for (const [key] of matrix) {
    if (!key) continue
    if (seen.has(key)) duplicates.add(key)
    seen.add(key)
  }
  const lines: KeyLine[] = matrix.map((fields, i) => {
    const key = fields[0] || ''
    const value = fields.at(-1)?.trim() ?? ''
    const reason = !key ? '缺少詞條鍵' : key.length > 256 ? '詞條鍵過長'
      : duplicates.has(key) ? '粘貼內容中有重複的詞條鍵'
      : fields.length !== width ? '列數不符'
      : width === keyedHeader.length && (!fields[2] || !['normal', 'absent', 'null', 'cleared'].includes(fields[3]!) || !/^\d+$/.test(fields[4]!)) ? '缺少列、原狀態或版本'
      : value === '—' || value === '∅' ? '請改用原文，無此詞請填 _' : ''
    return {
      number: i + (header ? 2 : 1), key, fields, value, reason, selected: false,
      columnId: width === keyedHeader.length ? fields[2] : undefined,
    }
  })
  if (!lines.length) throw new Error('請粘貼數據行')
  return lines
}

export async function resolveKeyRows(lines: KeyLine[], columnId: string, ids: string[]) {
  const keys = lines.filter(line => !line.reason && (!line.columnId || line.columnId === columnId)).map(line => line.key)
  const matches = new Map<string, ResolvedKey>()
  for (let i = 0; i < keys.length; i += 200) {
    const { data } = await $fetch<{ data: ResolvedKey[] }>('/api/faanjyut/resolve-keys', {
      method: 'POST', body: { keys: keys.slice(i, i + 200) },
    })
    for (const match of data) matches.set(match.key, match)
  }
  const positions = new Map(ids.map((id, i) => [id, i + 1]))
  const wanted: string[] = []
  for (const line of lines) {
    if (line.reason) continue
    if (line.columnId && line.columnId !== columnId) {
      line.reason = '原列與目標列不同'
      continue
    }
    const match = matches.get(line.key)
    if (!match?.lexemeId) {
      line.reason = match?.reason || '找不到詞條'
      continue
    }
    line.targetId = match.lexemeId
    line.position = positions.get(match.lexemeId)
    if (line.position) wanted.push(match.lexemeId)
    else line.reason = '不在當前篩選內'
  }
  return readGridRows(wanted, [columnId], [])
}

export function matchKeyLine(line: KeyLine, row: WorkspaceRow, columnId: string) {
  const cell = row.cells[columnId]
  const state = cell?.state ?? 'null'
  const baseVersion = cell?.version ?? 0
  const head = row.representativeChar?.display || row.representativeChar?.raw || ''
  const current = faanJyutCellInputValue(cell)
  line.head = head
  line.current = state === 'null' ? '未填' : state === 'absent' ? '無此詞' : current || '有記錄，無記音'
  if (row.sourceKey !== line.key) {
    line.reason = '詞條鍵已變更'
    return
  }
  const checks: string[] = []
  if (line.fields.length > 2 && line.fields[1] && line.fields[1] !== head) checks.push('原代表字「' + line.fields[1] + '」不符')
  if (line.columnId && (Number(line.fields[4]) !== baseVersion || (line.fields[3] === 'cleared' ? 'null' : line.fields[3]) !== state)) {
    checks.push('原版本 ' + line.fields[4] + '，現為 ' + baseVersion)
  }
  if (line.value === current) {
    line.reason = checks.join('，') || '相同'
    return
  }
  line.write = { lexemeId: row.id, columnId, baseVersion, value: line.value }
  line.action = !line.value ? '清空' : line.value === '_' ? '標無此詞' : state === 'null' ? '補入' : '覆蓋'
  if (!line.value) checks.push('空白跳過')
  else if (state !== 'null') checks.push('已有記錄')
  line.reason = checks.join('，')
  line.selected = !line.reason
}

export function problemText(lines: KeyLine[]) {
  return lines.map(line => [String(line.number), line.reason || '未選中', ...line.fields]
    .map(encodeGridText).join('\t')).join('\n')
}
