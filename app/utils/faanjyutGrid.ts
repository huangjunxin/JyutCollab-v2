import type { CellAddress, WorkspaceColumn, WorkspaceRow } from '~/types/faanjyut-workspace'
import { parseFaanjyutSenses } from '~shared/faanjyut-senses'
import { faanJyutCellInputValue } from './faanjyutFormat'

export function isLanguageColumn(col?: WorkspaceColumn) {
  return col?.sourceRole === 'domestic' || col?.sourceRole === 'external'
}

export function isThemeColumn(col?: WorkspaceColumn) {
  return ['DI', 'DJ', 'DK'].includes(col?.sourceColumnLetter ?? '')
}

export function encodeGridText(value: string) {
  return /["\t\r\n]/.test(value) ? '"' + value.replaceAll('"', '""') + '"' : value
}

export function parseGridText(text: string) {
  const lines: string[][] = []
  let row: string[] = []
  let value = ''
  let quoted = false
  const input = text.replace(/\r\n?/g, '\n')
  for (let i = 0; i < input.length; i++) {
    const char = input[i]
    if (quoted) {
      if (char !== '"') value += char
      else if (input[i + 1] === '"') { value += '"'; i++ }
      else quoted = false
    } else if (char === '"' && !value && input.indexOf('"', i + 1) >= 0) {
      quoted = true
    } else if (char === '\n' || char === '\t') {
      row.push(value)
      value = ''
      if (char === '\n') {
        lines.push(row)
        row = []
      }
    } else value += char
  }
  if (row.length || value || !input.endsWith('\n')) lines.push([...row, value])
  return lines
}

export async function readGridRows(ids: string[], columnIds: string[], loaded: WorkspaceRow[]) {
  const wanted = new Set(ids)
  const result = new Map(loaded.filter(row => wanted.has(row.id)).map(row => [row.id, row]))
  const missing = ids.filter(id => !result.has(id))
  for (let i = 0; i < missing.length; i += 120) {
    const { data } = await $fetch<{ data: { rows: WorkspaceRow[] } }>('/api/faanjyut/window', {
      method: 'POST', body: { ids: missing.slice(i, i + 120), columnIds },
    })
    for (const row of data.rows) result.set(row.id, row)
  }
  if (result.size !== wanted.size) throw new Error('部分詞條已移除，請更新字表後重試')
  return result
}

export const keyedHeader = ['sourceKey', '代表字', 'columnId', '原狀態', '原版本', '原文']
export type CopyFormat = 'raw' | 'display' | 'keyed'

function displayText(value: string, state: string | undefined, definition: boolean) {
  if (state === 'absent' || value === '_') return '—'
  if (state === 'cleared') return '∅'
  if (!definition || !value) return value
  const { senses } = parseFaanjyutSenses(value)
  const numbered = senses.length > 1 || /\{\d+\}/.test(value)
  return senses.map(s => numbered ? s.index + '. ' + s.text : s.text).join('\n') || value
}

export function copyGridText(rows: Map<string, WorkspaceRow>, cells: CellAddress[], format: CopyFormat = 'raw', definitionId?: string) {
  const lines: string[][] = []
  if (format === 'keyed') lines.push(keyedHeader)
  let current = ''
  for (const { lexemeId, columnId } of cells) {
    if (lexemeId !== current) {
      current = lexemeId
      lines.push([])
    }
    const row = rows.get(lexemeId)!
    const cell = row.cells[columnId]
    const value = faanJyutCellInputValue(cell)
    if (format === 'keyed') {
      if (!row.sourceKey) throw new Error('詞條 ' + lexemeId + ' 沒有詞條鍵')
      lines.at(-1)!.push(...[
        row.sourceKey, row.representativeChar?.display || row.representativeChar?.raw || '',
        columnId, cell?.state ?? 'null', String(cell?.version ?? 0), value,
      ].map(encodeGridText))
    } else {
      lines.at(-1)!.push(encodeGridText(format === 'display' ? displayText(value, cell?.state, columnId === definitionId) : value))
    }
  }
  return lines.map(row => row.length === 1 && row[0] === '' ? '""' : row.join('\t')).join('\n')
}
