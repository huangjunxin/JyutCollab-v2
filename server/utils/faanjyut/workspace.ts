import { FAANJYUT_METADATA_FIELDS } from '../../../shared/faanjyut-collaboration'
import { canEditColumn } from './matrix'

export function workspaceCanEdit(column: any, user: any): boolean {
  if (column.status !== 'active') return false
  if (column.sourceColumnLetter === 'I') return true
  if (FAANJYUT_METADATA_FIELDS[column.sourceColumnLetter])
    return user.role === 'admin'
  return canEditColumn(column, user)
}

export function workspaceColumns(columns: any[], user: any) {
  return columns
    .filter(
      (column) =>
        column.sourceRole === 'domestic' ||
        column.sourceRole === 'external' ||
        FAANJYUT_METADATA_FIELDS[column.sourceColumnLetter],
    )
    .map((column) => ({
      id: column.id,
      label: column.label,
      shortLabel: column.shortLabel,
      sourceRole: column.sourceRole,
      sourceColumnLetter: column.sourceColumnLetter,
      dialectId: column.dialectId,
      languageCode: column.languageCode,
      canEdit: workspaceCanEdit(column, user),
      style: column.style ?? null,
    }))
}

export function normalizeDefinition(value: string): string {
  if (!value.includes('$')) return value.trim()
  const closing: Record<string, string> = {
    '『': '』',
    '〔': '〕',
    '[': ']',
    '（': '）',
    '(': ')',
  }
  const stack: string[] = []
  let result = ''
  for (const char of value.trim()) {
    if (stack.length && char === stack[stack.length - 1]) stack.pop()
    else if (closing[char]) stack.push(closing[char]!)
    if (char === '$' && stack.length === 0) result += '；'
    else result += char
  }
  return result.replace(/[；;\s]+$/, '').trim()
}
