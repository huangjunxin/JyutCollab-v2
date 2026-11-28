import { FAANJYUT_METADATA_FIELDS } from '../../../shared/faanjyut-collaboration'
import { resolveFaanjyutColumnMeta } from '../../../shared/faanjyut-groups'
import { canEditColumn } from './matrix'

export function workspaceCanEdit(column: any, user: any): boolean {
  if (column.status !== 'active') return false
  if (column.sourceColumnLetter === 'I') return true
  if (FAANJYUT_METADATA_FIELDS[column.sourceColumnLetter])
    return user.role === 'admin'
  return canEditColumn(column, user)
}

export function workspaceColumns(
  columns: any[],
  user: any,
  filledCounts?: Map<string, number>,
) {
  return columns
    .filter(
      (column) =>
        column.sourceRole === 'domestic' ||
        column.sourceRole === 'external' ||
        FAANJYUT_METADATA_FIELDS[column.sourceColumnLetter],
    )
    .map((column) => {
      const meta = resolveFaanjyutColumnMeta(column)
      return {
        id: column.id,
        label: meta.roleGroup === 'meta' ? meta.displayLabel : column.label,
        rawLabel: column.label,
        shortLabel: column.shortLabel,
        fullName: column.fullName,
        fullNameNote: column.fullNameNote,
        sourceRole: column.sourceRole,
        sourceColumnLetter: column.sourceColumnLetter,
        dialectId: column.dialectId,
        languageCode: column.languageCode,
        canEdit: workspaceCanEdit(column, user),
        style: column.style ?? null,
        ...(column.sourceMeta?.note ? { sourceMeta: { note: column.sourceMeta.note } } : {}),
        ...(filledCounts ? { filledCount: filledCounts.get(column.id) ?? 0 } : {}),
      }
    })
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
