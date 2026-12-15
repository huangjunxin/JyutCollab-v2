import type { Ref } from 'vue'
import type { CellAddress, CellDraft, CellLease, WorkspaceCell, WorkspaceRow } from '~/types/faanjyut-workspace'
import { extractFaanJyutError } from '~/utils/faanjyutFormat'
import { addressKey } from './useFaanjyutDrafts'

type Envelope<T> = { success: boolean; data: T }
type WindowData = { rows: WorkspaceRow[]; leases?: CellLease[] }
const WINDOW_SIZE = 120
const WINDOW_MARGIN = 30
const WINDOW_STEP = 45
const ROW_CACHE_LIMIT = 360

export function useFaanjyutWindow(options: {
  orderedIds: Ref<string[]>; rows: Ref<WorkspaceRow[]>; windowStart: Ref<number>; loading: Ref<boolean>; loadingWindow: Ref<boolean>; error: Ref<string>
  matrixColumns: Ref<string[]>; drafts: Ref<Record<string, CellDraft>>; pending: Ref<Record<string, boolean>>; selected: Ref<CellAddress | null>
  currentCells: Map<string, Map<string, WorkspaceCell>>; getRevision: () => number; getLeaseRevision: () => number
  applyLeaseSnapshot: (ids: string[], columns: string[], leases: CellLease[], revision: number) => void
  updateMetadata: (row: WorkspaceRow, columnId: string, cell: WorkspaceCell) => void
  patchCell: (address: CellAddress, value: string) => void; syncSelectionSnapshots: (address: CellAddress | null) => void
}) {
  const { orderedIds, rows, windowStart, loading, loadingWindow, error, matrixColumns, drafts, pending, selected, currentCells, getRevision, getLeaseRevision, applyLeaseSnapshot, patchCell, syncSelectionSnapshots } = options
  const rowCache = new Map<string, WorkspaceRow>()
  let queuedViewportIndex: number | undefined
  let loadedWindow: { revision: number; ordering: string[]; columnIds: string[] } | undefined
  let windowRequest: { start: number; scope: string; ordering: string[]; force: boolean; controller: AbortController; promise: Promise<void> } | null = null
  function cacheRow(row: WorkspaceRow) {
    if (rowCache.has(row.id)) rowCache.delete(row.id)
    rowCache.set(row.id, row)
    if (rowCache.size > ROW_CACHE_LIMIT) {
      const oldestKey = rowCache.keys().next().value
      if (oldestKey) rowCache.delete(oldestKey)
    }
  }
  function cancelWindowRequest() {
    queuedViewportIndex = undefined
    windowRequest?.controller.abort()
    windowRequest = null
    loadingWindow.value = false
  }

  function loadViewport(index: number) {
    if (loading.value) return
    if (windowRequest) queuedViewportIndex = index
    else void loadWindow(index)
  }

  function currentWindowTarget() {
    const start = windowRequest?.start ?? windowStart.value
    return queuedViewportIndex ?? start + WINDOW_SIZE / 2
  }

  async function loadWindow(index: number, force = false): Promise<void> {
    const ordering = orderedIds.value
    const total = ordering.length
    if (!total) {
      cancelWindowRequest()
      loadedWindow = undefined
      rows.value = []
      windowStart.value = 0
      return
    }

    const revision = getRevision()
    const columnIds = [...matrixColumns.value]
    const scope = JSON.stringify([revision, columnIds])
    const previousWindow = loadedWindow
    const reuseRows =
      !force && previousWindow?.revision === revision && previousWindow.ordering === ordering
    const addedColumns = reuseRows
      ? columnIds.filter((id) => !previousWindow.columnIds.includes(id))
      : columnIds
    const target = Math.max(0, Math.min(total - 1, index))
    const center = target - WINDOW_SIZE / 2
    const maxStart = Math.max(0, total - WINDOW_SIZE)
    let start = windowStart.value
    const offset = target - start
    if (!reuseRows || offset < 0 || offset >= WINDOW_SIZE) start = center
    else if (offset < WINDOW_MARGIN && start > 0) start -= WINDOW_STEP
    else if (offset >= WINDOW_SIZE - WINDOW_MARGIN && start < maxStart) {
      start += WINDOW_STEP
    }

    const clampStart = (value: number) => Math.max(0, Math.min(maxStart, value))
    start = clampStart(start)
    if (
      (start > 0 && target - start < WINDOW_MARGIN) ||
      (start < maxStart && target - start >= WINDOW_SIZE - WINDOW_MARGIN)
    ) {
      start = clampStart(center)
    }

    if (
      windowRequest?.start === start &&
      windowRequest.scope === scope &&
      windowRequest.ordering === ordering &&
      (!force || windowRequest.force)
    ) {
      return windowRequest.promise
    }
    const sameRange = reuseRows && start === windowStart.value
    if (sameRange && !addedColumns.length) {
      loadedWindow = { revision, ordering, columnIds }
      return
    }

    cancelWindowRequest()
    const ids = ordering.slice(start, start + WINDOW_SIZE)
    const retainedIds = new Set(
      reuseRows && !addedColumns.length ? rows.value.map((row) => row.id) : [],
    )
    const requestedIds = ids.filter((id) => !retainedIds.has(id))
    const requestedColumns = sameRange ? addedColumns : columnIds
    const controller = new AbortController()
    loadingWindow.value = true

    if (!sameRange && !force) {
      const warmRows = ids
        .map((id) => rowCache.get(id))
        .filter((r): r is WorkspaceRow => !!r)
      if (warmRows.length > 0 && rows.value.length === 0) {
        rows.value = warmRows
      }
    }

    async function requestRows() {
      try {
        if (controller.signal.aborted || orderedIds.value !== ordering) return
        const leaseRevision = getLeaseRevision()
        const { data } = await $fetch<Envelope<WindowData>>('/api/faanjyut/window', {
          method: 'POST',
          body: { ids: requestedIds, columnIds: requestedColumns },
          signal: controller.signal,
        })
        if (controller.signal.aborted || orderedIds.value !== ordering) return
        if (data.leases) {
          applyLeaseSnapshot(requestedIds, requestedColumns, data.leases, leaseRevision)
        }

        const previousRows = new Map(rows.value.map((row) => [row.id, row]))
        const rowById = new Map<string, WorkspaceRow>()
        for (const row of data.rows) {
          const cached = currentCells.get(row.id)
          if (cached) {
            for (const columnId of requestedColumns) {
              const cell = cached.get(columnId)
              if (cell && (cell.version ?? 0) > (row.cells[columnId]?.version ?? 0)) {
                row.cells[columnId] = { ...row.cells[columnId], ...cell }
                options.updateMetadata(row, columnId, cell)
              }
            }
          }
          const previous = sameRange ? previousRows.get(row.id) : undefined
          if (previous) {
            const cells = { ...previous.cells }
            for (const columnId of requestedColumns) delete cells[columnId]
            row.cells = { ...cells, ...row.cells }
          }
          cacheRow(row)
          rowById.set(row.id, row)
        }
        rows.value = ids.flatMap((id) => {
          const row = rowById.get(id) ?? (retainedIds.has(id) ? previousRows.get(id) : undefined)
          return row ? [row] : []
        })
        windowStart.value = start
        loadedWindow = { revision, ordering, columnIds }
        for (const draft of Object.values(drafts.value)) {
          if (pending.value[addressKey(draft)]) patchCell(draft, draft.value)
        }
        syncSelectionSnapshots(selected.value)
      } catch (cause) {
        if (!controller.signal.aborted && orderedIds.value === ordering) {
          if (!reuseRows || addedColumns.length) {
            loadedWindow = undefined
            rows.value = []
          }
          error.value = extractFaanJyutError(cause, '載入行失敗')
        }
      } finally {
        if (windowRequest?.controller === controller) {
          windowRequest = null
          loadingWindow.value = false
          const nextIndex = queuedViewportIndex
          queuedViewportIndex = undefined
          if (nextIndex !== undefined) loadViewport(nextIndex)
        }
      }
    }

    const promise = requestRows()
    windowRequest = { start, scope, ordering, force, controller, promise }
    return promise
  }

  function waitWindow() { return windowRequest?.promise }
  function resetWindow() { cancelWindowRequest(); loadedWindow = undefined; rowCache.clear() }
  return { rowCache, cacheRow, waitWindow, resetWindow, cancelWindowRequest, currentWindowTarget, loadWindow, loadViewport }
}
