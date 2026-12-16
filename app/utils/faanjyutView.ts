import type { WorkspaceColumn, WorkspacePreset } from '~/types/faanjyut-workspace'
import { resolveFaanjyutColumnMeta } from '~shared/faanjyut-columns'

export function builtinViews(cols: WorkspaceColumn[]): WorkspacePreset[] {
  if (!cols.length) return []
  const coreIds = ['CZ', 'K', 'A', 'I'].flatMap((l) =>
    cols.filter((c) => c.sourceColumnLetter === l).map((c) => c.id),
  )
  const freezeCore = ['CZ', 'K', 'A'].flatMap((l) =>
    cols.filter((c) => c.sourceColumnLetter === l).map((c) => c.id),
  )
  const myEditable = cols.filter(c => c.canEdit).map(c => c.id)
  const metaAll = cols
    .filter((c) => resolveFaanjyutColumnMeta(c).role === 'meta')
    .map((c) => c.id)

  const domesticAll = cols
    .filter((c) => c.sourceRole === 'domestic')
    .map((c) => c.id)

  return [
    {
      id: 'builtin:editable',
      name: '我可編輯的列',
      columnIds: [...new Set([...coreIds, ...myEditable])],
      frozenColumnIds: freezeCore,
      builtin: true,
    },
    {
      id: 'builtin:metadata',
      name: '元數據與詞場',
      columnIds: [...new Set([...coreIds, ...metaAll])],
      frozenColumnIds: freezeCore,
      builtin: true,
    },
    {
      id: 'builtin:domestic',
      name: '全域內方言',
      columnIds: [...new Set([...coreIds, ...domesticAll])],
      frozenColumnIds: freezeCore,
      builtin: true,
    },
  ]
}

export function defaultWidth(column: WorkspaceColumn) {
  if (column.defaultWidth) return column.defaultWidth
  return ({ CZ: 260, K: 64, A: 86 } as Record<string, number>)[column.sourceColumnLetter ?? ''] ?? 102
}

export function reorderBefore(ids: string[], source: string, target: string) {
  const next = ids.filter(id => id !== source)
  const index = next.indexOf(target)
  if (index < 0 || !ids.includes(source)) return ids
  next.splice(index, 0, source)
  return next
}

export const gutterWidth = 44

export function frozenSpace(columns: WorkspaceColumn[], widths: Record<string, number>, frozen: string[]) {
  const ids = new Set(frozen)
  return columns.reduce((sum, c) => ids.has(c.id) ? sum + (widths[c.id] ?? defaultWidth(c)) : sum, 0)
}

export function minimumViewport(pinned: number, allFrozen: boolean) {
  return pinned ? gutterWidth + pinned + (allFrozen ? 0 : 80) : 0
}

export function layoutColumns(columns: WorkspaceColumn[], widths: Record<string, number>, frozen: string[], viewport: number) {
  const ids = new Set(frozen)
  const pinned = frozenSpace(columns, widths, frozen)
  const suspended = minimumViewport(pinned, ids.size === columns.length) > viewport
  let left = gutterWidth
  let before = 0
  const items = columns.map((column, index) => {
    const width = widths[column.id] ?? defaultWidth(column)
    const fixed = !suspended && ids.has(column.id)
    const after = suspended ? 0 : pinned - before - (fixed ? width : 0)
    const item = { column, index, width, left, frozen: fixed, before, after, isLastFrozen: fixed && !after }
    if (fixed) before += width
    left += width
    return item
  })
  return { items, suspended, width: Math.max(viewport, left) }
}
