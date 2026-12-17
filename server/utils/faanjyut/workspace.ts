import { FAANJYUT_METADATA_FIELDS } from '../../../shared/faanjyut-collaboration'
import { resolveFaanjyutColumnMeta } from '../../../shared/faanjyut-columns'
import { may, metadataAccess } from '../../../shared/faanjyut-access'
import { canEditColumn } from './matrix'

export function workspaceCanEdit(column: any, user: any): boolean {
  if (column.status !== 'active') return false
  if (!user) return false
  if (FAANJYUT_METADATA_FIELDS[column.sourceColumnLetter]) return may(user, metadataAccess(column.sourceColumnLetter))
  return canEditColumn(column, user)
}

export function workspaceColumnLabel(column: any): string {
  const meta = resolveFaanjyutColumnMeta(column)
  return meta.role === 'meta' ? column.displayLabel?.trim() || meta.displayLabel : column.label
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
      return {
        id: column.id,
        label: workspaceColumnLabel(column),
        defaultWidth: column.defaultWidth,
        customLabel: column.displayLabel,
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
