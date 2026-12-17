import type { WorkspaceColumn, WorkspaceDensity, WorkspacePreset } from '~/types/faanjyut-workspace'
import { defaultMatrix, resolveFaanjyutColumnMeta } from '~shared/faanjyut-columns'

export function builtinViews(cols: WorkspaceColumn[]): WorkspacePreset[] {
  if (!cols.length) return []
  const { matrixColumns, frozenColumnIds } = defaultMatrix(cols)
  const myEditable = cols.filter(c => c.canEdit && c.sourceRole === 'domestic').map(c => c.id)
  const metaAll = cols
    .filter((c) => resolveFaanjyutColumnMeta(c).role === 'meta')
    .map((c) => c.id)

  return [
    { id: 'builtin:domestic', name: '填表', columnIds: matrixColumns, frozenColumnIds, builtin: true },
    {
      id: 'builtin:editable',
      name: '我負責的方音',
      columnIds: [...new Set([...frozenColumnIds, ...myEditable])],
      frozenColumnIds,
      builtin: true,
    },
    {
      id: 'builtin:metadata',
      name: '詞條資料',
      columnIds: [...new Set([...frozenColumnIds, ...metaAll])],
      frozenColumnIds,
      builtin: true,
    },
  ]
}

export const densities = {
  ultra: { width: 58, height: 28, font: 12, definition: 142 },
  compact: { width: 68, height: 34, font: 13, definition: 176 },
  standard: { width: 86, height: 40, font: 14, definition: 214 },
  comfortable: { width: 110, height: 48, font: 15, definition: 260 },
}

export function defaultWidth(column: WorkspaceColumn, density: WorkspaceDensity = 'compact') {
  if (column.defaultWidth) return column.defaultWidth
  const d = densities[density]
  const fixed: Record<string, number> = {
    A: Math.max(78, d.width), CZ: d.definition, I: 36, K: 52, J: 52, M: 76,
  }
  return fixed[column.sourceColumnLetter ?? ''] ?? (column.sourceRole === 'external' ? d.width + 28 : d.width)
}

export function reorderBefore(ids: string[], source: string, target: string) {
  const next = ids.filter(id => id !== source)
  const index = next.indexOf(target)
  if (index < 0 || !ids.includes(source)) return ids
  next.splice(index, 0, source)
  return next
}

export const gutterWidth = 44

export function frozenSpace(columns: WorkspaceColumn[], widths: Record<string, number>, frozen: string[], density: WorkspaceDensity) {
  const ids = new Set(frozen)
  return columns.reduce((sum, c) => ids.has(c.id) ? sum + (widths[c.id] ?? defaultWidth(c, density)) : sum, 0)
}

export function minimumViewport(pinned: number, allFrozen: boolean) {
  return pinned ? gutterWidth + pinned + (allFrozen ? 0 : 80) : 0
}

export function layoutColumns(columns: WorkspaceColumn[], widths: Record<string, number>, frozen: string[], viewport: number, density: WorkspaceDensity) {
  const ids = new Set(frozen)
  const pinned = frozenSpace(columns, widths, frozen, density)
  const suspended = minimumViewport(pinned, ids.size === columns.length) > viewport
  let left = gutterWidth
  let before = 0
  const items = columns.map((column, index) => {
    const width = widths[column.id] ?? defaultWidth(column, density)
    const fixed = !suspended && ids.has(column.id)
    const after = suspended ? 0 : pinned - before - (fixed ? width : 0)
    const item = { column, index, width, left, frozen: fixed, before, after, isLastFrozen: fixed && !after }
    if (fixed) before += width
    left += width
    return item
  })
  return { items, suspended, width: Math.max(viewport, left) }
}
