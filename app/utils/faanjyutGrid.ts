import type { CellAddress, WorkspaceColumn, WorkspaceRow } from '~/types/faanjyut-workspace'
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

export function copyGridText(rows: Map<string, WorkspaceRow>, cells: CellAddress[]) {
  const lines: string[][] = []
  let current = ''
  for (const { lexemeId, columnId } of cells) {
    if (lexemeId !== current) {
      current = lexemeId
      lines.push([])
    }
    lines.at(-1)!.push(encodeGridText(faanJyutCellInputValue(rows.get(lexemeId)!.cells[columnId])))
  }
  return lines.map(row => row.length === 1 && row[0] === '' ? '""' : row.join('\t')).join('\n')
}
