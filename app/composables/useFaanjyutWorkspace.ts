import type {
  CellAddress,
  CellDraft,
  CellLease,
  EditSession,
  SavedCell,
  WorkspaceCell,
  WorkspaceCellChange,
  WorkspaceColumn,
  WorkspaceDensity,
  WorkspacePreferences,
  WorkspaceRow,
} from '~/types/faanjyut-workspace'
import { resolveAccess, type SheetAccess } from '~shared/faanjyut-access'
import { faanJyutCellState } from '~shared/faanjyut'
import { workspaceQuery, queryParams } from '~/utils/faanjyutQuery'
import { extractFaanJyutError } from '~/utils/faanjyutFormat'
import {
  addressKey,
  cellValue,
  sameCell,
  useFaanjyutDrafts,
} from './useFaanjyutDrafts'
import { useFaanjyutCollaboration } from './useFaanjyutCollaboration'
import { useFaanjyutBatch } from './useFaanjyutBatch'
import { useFaanjyutWindow } from './useFaanjyutWindow'

type Envelope<T> = { success: boolean; data: T }
export function useFaanjyutWorkspace(viewport?: {
  currentAnchor: () => string | undefined
  scrollToAnchor: (anchor?: string) => Promise<void>
}) {
  const { user } = useAuth()
  const toast = useToast()
  const columns = ref<WorkspaceColumn[]>([])
  const orderedIds = shallowRef<string[]>([])
  const rows = shallowRef<WorkspaceRow[]>([])
  const windowStart = ref(0)
  const loading = ref(false)
  const loadingWindow = ref(false)
  const error = ref('')
  const preferenceError = ref('')
  const staleRows = ref(new Set<string>())
  const queryFailed = ref(false)
  const access = ref<SheetAccess>(resolveAccess(user.value?.role ?? 'contributor'))
  const writeEnabled = ref(false)
  const canWrite = computed(() => writeEnabled.value && !queryFailed.value && !loading.value && !loadingWindow.value)
  const orderChanged = ref(false)
  const selected = ref<CellAddress | null>(null)
  const selectedRowMeta = ref<Pick<WorkspaceRow, 'id' | 'sourceKey' | 'sourceRow' | 'representativeChar' | 'definitionRaw'> | null>(null)
  const selectedCellSnapshot = ref<WorkspaceCell | undefined>(undefined)
  const editing = ref<EditSession | null>(null)
  const acquiring = ref<string | null>(null)
  const pending = ref<Record<string, boolean>>({})
  const conflicts = ref<EditSession | null>(null)
  const warnings = ref<{ draft: EditSession; messages: string[]; issues?: (CellAddress & { message: string })[] } | null>(null)
  const preferences = ref<WorkspacePreferences>({
    matrixColumns: [],
    display: {},
    references: [],
    favorites: [],
    widths: {},
    presets: [],
    frozenColumnIds: [],
    currentPresetId: null,
    density: 'compact',
  })
  const query = reactive(workspaceQuery())
  const lastQuery = shallowRef(workspaceQuery())
  const filterColumns = computed(() => query.columns ? query.columns.split(',') : preferences.value.matrixColumns)

  const resultsStale = ref(false)
  const coverageTotal = ref(0)
  let exampleRowId: string | undefined
  const matchColumns = shallowRef<Record<string, string[]>>({})
  const hiddenColumns = ref<string[]>([])
  const temporaryColumns = ref<string[]>([])
  const fromBottom = ref(false)
  const fillColumn = ref('')
  const taskFrozen = computed(() => {
    const context = ['A', 'CZ'].flatMap(letter => columns.value.filter(c => c.sourceColumnLetter === letter).map(c => c.id))
    const chosen = preferences.value.matrixColumns.filter(id => preferences.value.frozenColumnIds.includes(id)
      && ![fillColumn.value, query.left, query.right].includes(id))
    return [...new Set([...context, ...chosen])]
  })
  const taskColumns = computed(() => {
    const pair = query.left && query.right ? [query.left, query.right] : []
    if (!pair.length && !fillColumn.value) return []
    const references = fillColumn.value ? preferences.value.references.filter(id => columnIndex.value.has(id)) : []
    return [...new Set([...taskFrozen.value, ...pair, fillColumn.value, ...references].filter(Boolean))]
  })
  const matrixColumns = computed(() => [...new Set([
    ...(taskColumns.value.length ? taskColumns.value : preferences.value.matrixColumns.filter(id => !hiddenColumns.value.includes(id))), ...temporaryColumns.value,
  ])])
  const fillResults = reactive(new Map<string, 'saved' | 'other'>())
  const rowIndex = computed(() => new Map(rows.value.map(row => [row.id, row])))
  const columnIndex = computed(() => new Map(columns.value.map(col => [col.id, col])))
  const saving = new Map<string, Promise<boolean>>()
  const currentCells = new Map<string, Map<string, WorkspaceCell>>()

  let preferenceTimer: ReturnType<typeof setTimeout> | undefined
  let queryGeneration = 0
  let rowRevision = 0
  let editGeneration = 0
  let preferencesLoaded = false

  const visibleColumns = computed(() =>
    matrixColumns.value
      .map((id) => columnIndex.value.get(id))
      .filter((c): c is WorkspaceColumn => !!c),
  )

  const savedAt = ref(0)
  const pendingCount = computed(
    () => Object.values(pending.value).filter(Boolean).length,
  )

  function getCell(address: CellAddress) {
    const row = rowIndex.value.get(address.lexemeId)
    if (row) return row.cells[address.columnId]
    const cachedRow = rowCache.get(address.lexemeId)
    if (cachedRow?.cells[address.columnId]) return cachedRow.cells[address.columnId]
    return (
      currentCells.get(address.lexemeId)?.get(address.columnId) ??
      (sameCell(selected.value, address) ? selectedCellSnapshot.value : undefined)
    )
  }

  const draftStore = useFaanjyutDrafts({
    getUserId: () => user.value?.id,
    onStorageError: (message) => {
      toast.add({ title: message, color: 'warning', id: 'fj-storage' })
    },
  })
  const { drafts, draftList, storageError, retryStorage, persistDraft, forgetDraft, loadDrafts, resetDrafts } = draftStore

  function enrichDraftContext(draft: CellDraft): CellDraft {
    const row =
      rowIndex.value.get(draft.lexemeId) ??
      rowCache.get(draft.lexemeId)
    const sourceKey = draft.sourceKey || row?.sourceKey || (selectedRowMeta.value?.id === draft.lexemeId ? selectedRowMeta.value.sourceKey : undefined)
    const representativeChar =
      draft.representativeChar ||
      row?.representativeChar?.display ||
      row?.representativeChar?.raw ||
      (selectedRowMeta.value?.id === draft.lexemeId
        ? selectedRowMeta.value.representativeChar?.display || selectedRowMeta.value.representativeChar?.raw
        : undefined)
    const definitionSnippet =
      draft.definitionSnippet ||
      (row?.definitionRaw ? row.definitionRaw.slice(0, 60) : undefined) ||
      (selectedRowMeta.value?.id === draft.lexemeId && selectedRowMeta.value.definitionRaw
        ? selectedRowMeta.value.definitionRaw.slice(0, 60)
        : undefined)
    return {
      ...draft,
      ...(sourceKey ? { sourceKey } : {}),
      ...(representativeChar ? { representativeChar } : {}),
      ...(definitionSnippet ? { definitionSnippet } : {}),
    }
  }

  function persistEnrichedDraft(draft: CellDraft) {
    persistDraft(enrichDraftContext(draft))
  }

  async function syncColumns() {
    const generation = queryGeneration
    try {
      const { data } = await $fetch<Envelope<{ columns: WorkspaceColumn[]; writeEnabled: boolean; access: SheetAccess }>>('/api/faanjyut/workspace', { query: { view: 'columns' } })
      if (generation !== queryGeneration) return
      const counts = columnIndex.value
      columns.value = data.columns.map(column => ({ ...column, filledCount: counts.get(column.id)?.filledCount }))
      access.value = data.access
      writeEnabled.value = data.writeEnabled
      await parkInvalidEditor()
      const ids = preferences.value.matrixColumns.filter(id => columnIndex.value.has(id))
      if (ids.length !== preferences.value.matrixColumns.length) await changeColumns(ids)
    } catch (cause) {
      error.value = extractFaanJyutError(cause)
    }
  }

  async function parkInvalidEditor() {
    const edit = editing.value
    if (edit && (!writeEnabled.value || !columnIndex.value.get(edit.columnId)?.canEdit || !orderedIds.value.includes(edit.lexemeId))) {
      await parkDraft()
      toast.add({ title: '此格已移除或轉為只讀，修改已保留在草稿箱', color: 'warning' })
    }
  }

  async function syncWorkspace() {
    if (!preferencesLoaded || loading.value) return
    const anchor = viewport?.currentAnchor() ?? selected.value?.lexemeId ?? rows.value[0]?.id
    await refresh(anchor, true, true)
    if (!error.value && !loading.value) await viewport?.scrollToAnchor(anchor && orderedIds.value.includes(anchor) ? anchor : rows.value[0]?.id)
  }

  const collaboration = useFaanjyutCollaboration({
    getSelected: () => selected.value,
    getEditing: () => editing.value,
    getWarningDraft: () => warnings.value?.draft ?? null,
    getCellVersion: (address) => getCell(address)?.version ?? -1,
    isPendingCell: (key) => !!pending.value[key],
    onCellPatch: patchCell,
    onLeaseExpired: (session) => {
      if (
        editing.value?.token !== session.token &&
        warnings.value?.draft.token !== session.token
      ) {
        return
      }
      persistEnrichedDraft({ ...session, error: '編輯權已失效，請重新打開草稿。' })
      if (editing.value?.token === session.token) editing.value = null
      if (warnings.value?.draft.token === session.token) warnings.value = null
      error.value = '連接中斷或編輯權已失效，文字已保留為草稿。'
    },
    onReconnect: syncWorkspace,
    onOrderChanged: () => {
      ++rowRevision
      orderChanged.value = true
    },
    onColumnsChanged: syncColumns,
    onCommentChanged: (lexemeId, columnId) => {
      void syncRowCommentCount(lexemeId, columnId)
    },
    onBeforeUnloadFlush: flushPreferencesKeepalive,
  })

  const {
    connected,
    people,
    locks,
    sessionId,
    onlineCount,
    commentEvent,
    updateLease,
    applyLeaseSnapshot,
    applyRemote,
    publishSelection,
    connect,
    disconnect,
    resetCollaboration,
  } = collaboration

  function syncSelectionSnapshots(address: CellAddress | null) {
    if (!address) {
      selectedRowMeta.value = null
      selectedCellSnapshot.value = undefined
      return
    }
    const row =
      rowIndex.value.get(address.lexemeId) ??
      rowCache.get(address.lexemeId)
    if (row) {
      selectedRowMeta.value = {
        id: row.id,
        sourceKey: row.sourceKey,
        sourceRow: row.sourceRow,
        representativeChar: row.representativeChar,
        definitionRaw: row.definitionRaw,
      }
    } else if (selectedRowMeta.value?.id !== address.lexemeId) {
      selectedRowMeta.value = null
    }
    selectedCellSnapshot.value = getCell(address)
  }

  function updateMetadata(row: WorkspaceRow, columnId: string, cell: WorkspaceCell) {
    const letter = columnIndex.value.get(columnId)?.sourceColumnLetter
    const raw = cell.state === 'normal' ? cell.raw ?? '' : ''
    if (letter === 'CZ') row.definitionRaw = raw
    if (letter === 'K') row.representativeChar = { raw, display: raw }
    if (letter === 'A') row.compositePronunciation = { raw, display: raw }
    const level = { DI: 'level1', DJ: 'level2', DK: 'level3' }[letter ?? '']
    if (level) row.theme = { ...row.theme, [level]: raw }
  }

  function patchCells(changes: Array<CellAddress & { value: string; version?: number; state?: string; previousState?: string; previousValue?: string }>) {
    if (query.left || query.q || query.cellFilter || query.columnFilters.length || query.theme || query.rowMark || query.sortBy !== 'matrixOrder') {
      for (const change of changes) {
        if (change.version !== undefined && change.version !== (getCell(change)?.version ?? 0)) {
          staleRows.value.add(change.lexemeId)
          resultsStale.value = true
        }
      }
    }
    const changed = new Map<string, WorkspaceRow>()
    for (const change of changes) {
      const { lexemeId, columnId, value, version } = change
      const state = change.state ?? faanJyutCellState(value)
      const before = getCell(change)
      const col = columnIndex.value.get(columnId)
      if (lexemeId !== exampleRowId && col?.filledCount !== undefined &&
          version !== undefined && version > (before?.version ?? 0) && (before || change.previousState)) {
        const filled = (s?: string, raw?: string) => Number(s === 'absent' || s === 'normal' && !!raw)
        col.filledCount += filled(state, value) - filled(change.previousState ?? before?.state, change.previousValue ?? before?.raw)
      }
      const delta = { raw: value, state, ...(version === undefined ? {} : { version }) }
      if (version !== undefined) {
        if (columnId === fillColumn.value) {
          if (state === 'null') fillResults.delete(lexemeId)
          else fillResults.set(lexemeId, pending.value[addressKey(change)] ? 'saved' : 'other')
        }
        const cells = currentCells.get(lexemeId) ?? new Map<string, WorkspaceCell>()
        cells.set(columnId, delta)
        currentCells.set(lexemeId, cells)
      }
      const old = rowIndex.value.get(lexemeId) ?? rowCache.get(lexemeId)
      if (!old) continue
      const row = changed.get(lexemeId) ?? { ...old, cells: { ...old.cells } }
      row.cells[columnId] = { ...row.cells[columnId], ...delta }
      updateMetadata(row, columnId, delta)
      changed.set(lexemeId, row)
    }
    if (!changed.size) return
    changed.forEach(cacheRow)
    rows.value = rows.value.map(row => changed.get(row.id) ?? row)
    if (selected.value && changed.has(selected.value.lexemeId)) syncSelectionSnapshots(selected.value)
  }

  function patchCell(address: CellAddress, value: string, version?: number, state?: string) {
    patchCells([{ ...address, value, version, state }])
  }

  function applyConfirmedChanges(changes: WorkspaceCellChange[]) {
    patchCells(changes.filter(change => change.version > (getCell(change)?.version ?? -1)))
  }

  const { rowCache, cacheRow, waitWindow, resetWindow, cancelWindowRequest, currentWindowTarget, loadWindow, loadViewport } = useFaanjyutWindow({
    orderedIds, rows, windowStart, loading, loadingWindow, error, matrixColumns, drafts, pending, selected, currentCells,
    getRevision: () => rowRevision, getLeaseRevision: () => collaboration.getLeaseRevision(),
    applyLeaseSnapshot, patchCell, syncSelectionSnapshots, updateMetadata,
  })

  async function syncRowCommentCount(lexemeId: string, columnId?: string) {
    if (query.hasComments) {
      staleRows.value.add(lexemeId)
      resultsStale.value = true
    }
    if (columnId && !matrixColumns.value.includes(columnId)) return
    const generation = queryGeneration
    await waitWindow()
    if (generation !== queryGeneration || !rowIndex.value.has(lexemeId)) return
    try {
      const { data } = await $fetch<Envelope<{ total: number; unresolvedCount: number }>>(
        '/api/faanjyut/comments', { query: { lexemeId, columnId, countsOnly: 'true' } },
      )
      const row = rowIndex.value.get(lexemeId)
      if (!row || generation !== queryGeneration) return
      const counts = { commentCount: data.total, unresolvedCount: data.unresolvedCount }
      const updated = columnId
        ? { ...row, cells: { ...row.cells, [columnId]: { ...row.cells[columnId], ...counts } } }
        : { ...row, ...counts }
      cacheRow(updated)
      rows.value = rows.value.map(item => item === row ? updated : item)
      if (selected.value?.lexemeId === lexemeId) syncSelectionSnapshots(selected.value)
    } catch {
      if (generation === queryGeneration) resultsStale.value = true
    }
  }

  async function loadCurrent(address: CellAddress) {
    const res = await $fetch<Envelope<{ rows: WorkspaceRow[] }>>(
      '/api/faanjyut/window',
      {
        method: 'POST',
        body: { ids: [address.lexemeId], columnIds: [address.columnId] },
      },
    )
    if (!res.data.rows.length) throw new Error('詞條已移除')
    const cell = res.data.rows[0]?.cells[address.columnId]
    patchCell(address, cellValue(cell), cell?.version ?? 0, cell?.state)
  }

  async function refresh(anchorId?: string, includeColumns = false, background = false) {
    if (!background) {
      ++editGeneration
      acquiring.value = null
    }
    const generation = ++queryGeneration
    cancelWindowRequest()
    loading.value = true
    if (!background) await finish()
    if (generation !== queryGeneration) return
    error.value = ''
    try {
      const res = await $fetch<
        Envelope<{
          access?: SheetAccess
          columns?: WorkspaceColumn[]
          orderedIds: string[]
          coverageTotal?: number
          exampleRowId?: string
          matchColumns?: Record<string, string[]>
          writeEnabled: boolean
          preferences?: Partial<WorkspacePreferences>
        }>
      >('/api/faanjyut/workspace', {
        query: {
          ...queryParams(query),
          fill: fillColumn.value || undefined,
          bottom: fromBottom.value ? 'true' : undefined,
          columns:
            query.cellFilter && (preferencesLoaded || query.columns)
            ? filterColumns.value.join(',')
              : undefined,
          view: preferencesLoaded && !includeColumns ? 'rows' : undefined,
        },
      })
      if (generation !== queryGeneration) return

      lastQuery.value = workspaceQuery(queryParams(query))
      staleRows.value.clear()
      queryFailed.value = false
      resultsStale.value = false
      matchColumns.value = res.data.matchColumns ?? {}
      exampleRowId = res.data.exampleRowId
      coverageTotal.value = res.data.coverageTotal ?? coverageTotal.value
      if (res.data.columns) columns.value = res.data.columns
      const oldPosition = anchorId ? orderedIds.value.indexOf(anchorId) : 0
      orderedIds.value = res.data.orderedIds
      if (res.data.access) access.value = res.data.access
      writeEnabled.value = res.data.writeEnabled
      if (background) await parkInvalidEditor()
      if (anchorId && !orderedIds.value.includes(anchorId)) {
        anchorId = orderedIds.value[Math.max(0, Math.min(oldPosition, orderedIds.value.length - 1))]
        if (anchorId) toast.add({ title: '原行已離開結果，已定位至鄰近行' })
      }
      if (selected.value && !editing.value && !orderedIds.value.includes(selected.value.lexemeId)) {
        selected.value = null
        syncSelectionSnapshots(null)
        publishSelection()
      }
      if (!preferencesLoaded && res.data.preferences) {
        preferences.value = {
          ...preferences.value,
          ...res.data.preferences,
          density: res.data.preferences.density || 'compact',
        }
        preferencesLoaded = true
      }
      preferences.value.matrixColumns = preferences.value.matrixColumns.filter(
        (id) => columns.value.some((c) => c.id === id),
      )
      preferences.value.frozenColumnIds =
        preferences.value.frozenColumnIds.filter((id) =>
          preferences.value.matrixColumns.includes(id),
        )
      orderChanged.value = false
      await loadWindow(
        Math.max(0, anchorId ? orderedIds.value.indexOf(anchorId) : 0),
        true,
      )
    } catch (cause) {
      if (generation !== queryGeneration) return
      queryFailed.value = true

      error.value = extractFaanJyutError(cause)
      if (preferencesLoaded) error.value += '。仍顯示上次的 ' + orderedIds.value.length + ' 行'
      resultsStale.value = true
    } finally {
      if (generation === queryGeneration) loading.value = false
    }
  }

  async function savePreferences() {
    clearTimeout(preferenceTimer)
    preferenceTimer = undefined
    try {
      await $fetch('/api/faanjyut/preferences', {
        method: 'PUT',
        body: preferences.value,
      })
      preferenceError.value = ''
    } catch (cause) {
      preferenceError.value = extractFaanJyutError(cause)
      toast.add({
        title: '偏好設置未保存',
        description: extractFaanJyutError(cause),
        color: 'error',
      })
    }
  }

  function queuePreferences() {
    clearTimeout(preferenceTimer)
    preferenceTimer = setTimeout(() => {
      preferenceTimer = undefined
      void savePreferences()
    }, 350)
  }

  function flushPreferencesKeepalive() {
    if (!preferenceTimer) return
    clearTimeout(preferenceTimer)
    preferenceTimer = undefined
    if (typeof fetch === 'function') {
      void fetch('/api/faanjyut/preferences', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(preferences.value),
        keepalive: true,
        credentials: 'same-origin',
      }).catch(() => {})
    }
  }

  async function changeColumns(ids: string[], frozenIds?: string[]) {
    if (!ids.length || ids.length > 250 || (frozenIds?.length ?? 0) > 50) {
      toast.add({ title: '請顯示 1 至 250 列，最多凍結 50 列', color: 'warning' })
      return
    }
    ++editGeneration
    ++queryGeneration
    const generation = queryGeneration
    const target = currentWindowTarget()
    cancelWindowRequest()
    acquiring.value = null
    loading.value = false
    await finish()
    if (generation !== queryGeneration) return
    const previousIds = preferences.value.matrixColumns
    hiddenColumns.value = []
    preferences.value.matrixColumns = ids
    temporaryColumns.value = temporaryColumns.value.filter(id => !ids.includes(id))
    const filterChanged = query.cellFilter && (!!query.columns || previousIds.length !== ids.length ||
      ids.some(id => !previousIds.includes(id)))
    preferences.value.frozenColumnIds = (
      frozenIds ?? preferences.value.frozenColumnIds
    ).filter((id) => ids.includes(id))
    if (selected.value && !matrixColumns.value.includes(selected.value.columnId)) {
      selected.value = ids[0] ? { ...selected.value, columnId: ids[0] } : null
      syncSelectionSnapshots(selected.value)
    }
    queuePreferences()
    if (filterChanged) {
      query.columns = ''
      await refresh(selected.value?.lexemeId ?? rows.value[0]?.id)
    }
    else await loadWindow(target)
  }

  async function release(session: EditSession) {
    if (!session.token) return
    try {
      await $fetch('/api/faanjyut/lease', {
        method: 'POST',
        body: {
          lexemeId: session.lexemeId,
          columnId: session.columnId,
          token: session.token,
          sessionId: sessionId.value,
          action: 'release',
        },
      })
    } catch {}
  }

  function needsSave(session: EditSession) {
    return session.value !== session.baseValue
  }

  async function acquire(session: EditSession) {
    const { lexemeId, columnId } = session
    const key = addressKey(session)
    acquiring.value = key
    try {
      const { data } = await $fetch<Envelope<{
        token: string; expiresAt: string; value: string; version: number; state?: string
      }>>('/api/faanjyut/lease', {
        method: 'POST',
        body: { lexemeId, columnId, sessionId: sessionId.value, action: 'acquire' },
      })
      session.token = data.token
      session.expiresAt = data.expiresAt
      if (session.cancelled) return false
      const changed = data.version !== session.baseVersion || data.value !== session.baseValue
      const dirty = needsSave(session)
      const state = data.state ?? faanJyutCellState(data.value)
      if (changed) patchCells([{
        ...session, value: data.value, version: data.version, state,
        previousValue: session.baseValue, previousState: session.baseState,
      }])
      if (changed && dirty && data.value !== session.value) {
        conflicts.value = { ...session }
        persistEnrichedDraft({ ...session, conflict: true, error: '此格已有後續修改，請比較兩個版本。' })
        if (editing.value === session) editing.value = null
        await release(session)
        return false
      }
      if (!dirty) session.value = data.value
      session.baseValue = data.value
      session.baseState = state
      session.baseVersion = data.version
      return true
    } catch (cause: any) {
      if (session.cancelled) return false
      if (pending.value[key]) patchCell(session, session.baseValue, session.baseVersion, session.baseState)
      const owner = cause?.data?.data?.owner
      if (owner?.sessionId && owner?.expiresAt) updateLease({ lexemeId, columnId, ...owner }, 'acquire')
      const message = owner?.name ? owner.name + ' 正在編輯此格' : extractFaanJyutError(cause)
      if (editing.value === session && !owner && (!navigator.onLine || !cause?.response && !cause?.statusCode && !cause?.status)) {
        session.ready = undefined
        toast.add({ title: '離線編輯，文字會保存在本地', color: 'warning' })
        return false
      }
      if (editing.value === session) editing.value = null
      if (needsSave(session)) persistEnrichedDraft({ ...session, error: message })
      toast.add({ title: message, color: 'warning' })
      return false
    } finally {
      if (acquiring.value === key) acquiring.value = null
    }
  }

  async function begin(
    address: CellAddress,
    replacement?: string,
    { restore, expected, commit }: {
      restore?: boolean
      expected?: { version: number; value: string }
      commit?: boolean
    } = {},
  ) {
    const key = addressKey(address)
    const peer = locks.value[key]
    const col = columnIndex.value.get(address.columnId)
    if (!canWrite.value || !col?.canEdit || (peer && peer.sessionId !== sessionId.value)) {
      toast.add({ title: peer ? (peer.name || '協作者') + ' 正在編輯此格' : '此格只讀', color: 'warning' })
      return
    }
    if (editing.value && sameCell(editing.value, address)) {
      if (replacement !== undefined) updateValue(editing.value.value + replacement)
      return
    }
    const generation = ++editGeneration
    if (editing.value) void finish()
    const pendingSave = saving.get(key)
    if (pendingSave) {
      const draft = drafts.value[key]
      if (draft && replacement !== undefined) {
        persistEnrichedDraft({ ...draft, value: draft.value + replacement, mutationId: undefined })
      }
      await pendingSave
      replacement = undefined
    }
    if (generation !== editGeneration || warnings.value || pending.value[key]) return
    const { lexemeId, columnId } = address
    selected.value = { lexemeId, columnId }
    syncSelectionSnapshots(selected.value)
    publishSelection()
    const current = getCell(address)
    const previous = drafts.value[key]
    const baseValue = expected?.value ?? previous?.baseValue ?? cellValue(current)
    const baseVersion = expected?.version ?? previous?.baseVersion ?? current?.version ?? 0
    const value = replacement ?? previous?.value ?? baseValue
    if (previous && !restore && !expected) {
      toast.add({ title: replacement === undefined ? '繼續本地草稿' : '輸入將取代草稿，按 Esc 恢復原稿', color: 'info' })
    }
    const session: EditSession = reactive({
      lexemeId, columnId, token: '', expiresAt: '', baseValue, baseVersion, value,
      baseState: current?.state ?? previous?.baseState ?? 'null',
      cursor: replacement === undefined ? previous?.cursor : undefined,
      originalDraft: previous, updatedAt: Date.now(),
      mutationId: restore && !expected ? previous?.mutationId : undefined,
    })
    if (!commit) editing.value = session
    if (needsSave(session)) persistEnrichedDraft(session)
    if (navigator.onLine) session.ready = acquire(session)
    else toast.add({ title: '離線編輯，文字會保存在本地', color: 'warning' })
    if (commit) await saveSession(session)
  }

  function updateValue(value: string) {
    const session = editing.value
    if (!session) return
    session.value = value
    session.mutationId = undefined
    session.updatedAt = Date.now()
    persistEnrichedDraft(session)
  }

  async function submit(session: EditSession, acknowledge?: string[]) {
    const key = addressKey(session)
    if (!session.ready) {
      persistEnrichedDraft({ ...session, error: '離線草稿，連接後可重試。' })
      return false
    }
    // 先更新畫面，版本、進度和撤銷記錄在伺服器確認後才更新。
    patchCell(session, session.value)
    if (!(await session.ready)) return false
    if (!needsSave(session)) {
      forgetDraft(session)
      await release(session)
      return true
    }
    const mutationId = session.mutationId ?? crypto.randomUUID()
    const draft = { ...session, mutationId }
    if (!drafts.value[key] || drafts.value[key]?.value === draft.value) {
      persistEnrichedDraft(draft)
    }
    try {
      const res = await $fetch<Envelope<SavedCell>>(
        '/api/faanjyut/edit',
        {
          method: 'POST',
          body: {
            lexemeId: session.lexemeId,
            columnId: session.columnId,
            token: session.token,
            baseVersion: session.baseVersion,
            value: session.value,
            sessionId: sessionId.value,
            mutationId,
            ackWarnings: acknowledge,
          },
        },
      )
      const { value, version } = res.data
      savedAt.value = Date.now()
      const state = res.data.state ?? faanJyutCellState(value)
      patchCells([{ ...session, value, version, state, previousState: session.baseState, previousValue: session.baseValue }])
      const latest = drafts.value[key]
      if (latest?.mutationId === mutationId) forgetDraft(session)
      else if (latest) persistEnrichedDraft({ ...latest, baseValue: value, baseVersion: version, baseState: state })
      if (version !== session.baseVersion) {
        batch.record([{
          lexemeId: session.lexemeId, columnId: session.columnId, value, version, state,
          previousValue: session.baseValue, previousState: res.data.previousState ?? session.baseState ?? 'null',
        }])
      }
      return true
    } catch (cause: any) {
      patchCell(session, session.baseValue, session.baseVersion, session.baseState)
      const details =
        cause?.data?.data ?? cause?.data ?? cause?.response?._data?.data
      const savedDraft = drafts.value[key]
      const retained =
        savedDraft && savedDraft.mutationId !== mutationId ? savedDraft : draft
      if (details?.warnings?.length) {
        persistEnrichedDraft({ ...retained, error: '請檢查義項引用。' })
        warnings.value = { draft, messages: details.warnings, issues: details.issues }
      } else {
        persistEnrichedDraft({ ...retained, error: extractFaanJyutError(cause) })
        if (
          cause?.statusCode === 409 ||
          cause?.status === 409 ||
          cause?.data?.statusCode === 409 ||
          cause?.response?.status === 409
        ) {
          try {
            await loadCurrent(session)
            persistEnrichedDraft({ ...retained, conflict: true, error: '請比較新版本與草稿。' })
            conflicts.value = retained as EditSession
          } catch {
            error.value = '未能加載當前值，草稿已保留。'
          }
        }
        toast.add({
          title: '文字已保留為草稿',
          description: extractFaanJyutError(cause),
          color: 'error',
        })
        await release(session)
      }
      return false
    }
  }

  async function parkDraft() {
    const session = editing.value
    if (!session) return
    if (!needsSave(session)) return finish()
    editing.value = null
    session.cancelled = true
    persistEnrichedDraft(session)
    await session.ready
    await release(session)
    applyRemote(session)
  }

  async function finish(cancel = false) {
    const session = editing.value
    if (!session) return true
    editing.value = null
    if (cancel || !needsSave(session)) {
      session.cancelled = true
      if (cancel && session.originalDraft) persistEnrichedDraft(session.originalDraft)
      else forgetDraft(session)
      await session.ready
      await release(session)
      applyRemote(session)
      return true
    }
    return saveSession(session)
  }

  async function awaitPendingSaves() {
    if (saving.size) await Promise.allSettled([...saving.values()])
  }

  async function saveSession(session: EditSession, acknowledge?: string[]) {
    const key = addressKey(session)
    pending.value[key] = true
    const task = submit(session, acknowledge)
    saving.set(key, task)
    try {
      return await task
    } finally {
      if (saving.get(key) === task) saving.delete(key)
      delete pending.value[key]
      applyRemote(session)
    }
  }

  async function confirmWarnings(accept: boolean, resume = true) {
    const dialog = warnings.value
    if (!dialog) return
    warnings.value = null
    if (accept) return saveSession(dialog.draft, dialog.messages)
    await release(dialog.draft)
    applyRemote(dialog.draft)
    if (resume) await begin(dialog.draft, undefined, { restore: true })
  }

  const batch = useFaanjyutBatch({
    rows, orderedIds, columnIndex, drafts, pending, sessionId, writeEnabled: canWrite, error, locks,
    finish, awaitPendingSaves, applyRemote, patchCells: updates => {
      patchCells(updates)
      if (updates.length) savedAt.value = Date.now()
    },
  })

  async function retryDraft(draft: CellDraft) {
    if (!navigator.onLine || pending.value[addressKey(draft)] || editing.value) return false
    const lock = locks.value[addressKey(draft)]
    if (lock && lock.sessionId !== sessionId.value) {
      persistEnrichedDraft({ ...draft, error: (lock.name || '協作者') + ' 正在編輯此格' })
      return false
    }
    await begin(draft, undefined, { restore: true })
    return sameCell(editing.value, draft) && await finish()
  }

  async function retryAllDrafts() {
    let saved = 0
    const list = draftList.value
    for (const draft of list) {
      if (warnings.value || conflicts.value || !navigator.onLine) break
      if (await retryDraft(draft)) saved++
    }
    toast.add({ title: '已保存 ' + saved + ' 條，待處理 ' + (list.length - saved) + ' 條',
      color: saved === list.length ? 'success' : 'warning' })
  }

  async function select(address: CellAddress | null) {
    ++editGeneration
    acquiring.value = null
    if (!sameCell(editing.value, address)) void finish()
    selected.value = address && { lexemeId: address.lexemeId, columnId: address.columnId }
    syncSelectionSnapshots(address)
    publishSelection()
  }

  async function findBlank(direction: -1 | 1) {
    const origin = selected.value
    const ids = orderedIds.value
    if (!origin) return
    const start = ids.indexOf(origin.lexemeId)
    if (start < 0) return
    const columnId = origin.columnId
    let blanks: Set<string> | undefined
    for (let i = start + direction; i >= 0 && i < ids.length; i += direction) {
      const lexemeId = ids[i]!
      if (lexemeId === exampleRowId) continue
      const target = { lexemeId, columnId }
      const key = addressKey(target)
      const lock = locks.value[key]
      if (drafts.value[key] || pending.value[key] || (lock && lock.sessionId !== sessionId.value)) continue
      const row = rowIndex.value.get(lexemeId)
      if (row) {
        if (!cellValue(row.cells[columnId])) return target
        continue
      }
      if (!blanks) {
        const { data } = await $fetch<Envelope<{ orderedIds: string[] }>>('/api/faanjyut/workspace', {
          query: { view: 'rows', fill: columnId },
        })
        if (origin !== selected.value || ids !== orderedIds.value || editing.value) return
        blanks = new Set(data.orderedIds)
      }
      if (blanks.has(lexemeId)) return target
    }
    toast.add({ title: direction < 0 ? '上方已沒有未填格' : '下方已沒有未填格' })
  }

  async function navigateCell(dx: number, dy: number) {
    const ids = orderedIds.value
    const cols = visibleColumns.value
    if (!ids.length || !cols.length) return
    const row = Math.max(0, ids.indexOf(selected.value?.lexemeId ?? ids[0]!))
    const col = Math.max(0, cols.findIndex(c => c.id === selected.value?.columnId))
    const next = Math.max(0, Math.min(ids.length - 1, row + dy))
    const column = cols[Math.max(0, Math.min(cols.length - 1, col + dx))]!
    await select({ lexemeId: ids[next]!, columnId: column.id })
    await loadWindow(next)
  }

  const hits = computed<CellAddress[]>(() => {
    const first = matrixColumns.value[0]
    if (!query.q || !first) return []
    const rank = new Map(preferences.value.matrixColumns.map((id, index) => [id, index]))
    return orderedIds.value.flatMap(lexemeId => {
      if (staleRows.value.has(lexemeId)) return []
      const ids = matchColumns.value[lexemeId] ?? [first]
      return [...ids].sort((a, b) => (rank.get(a) ?? Infinity) - (rank.get(b) ?? Infinity))
        .map(columnId => ({ lexemeId, columnId }))
    })
  })

  function isCellSearchHit(row: WorkspaceRow, column: WorkspaceColumn) {
    return !!query.q && !staleRows.value.has(row.id) && !!matchColumns.value[row.id]?.includes(column.id)
  }

  function findNextHit(direction: 1 | -1) {
    const list = hits.value
    if (!list.length) return null
    const index = list.findIndex(hit => sameCell(hit, selected.value))
    if (index < 0 && selected.value) {
      const row = orderedIds.value.indexOf(selected.value.lexemeId)
      if (row >= 0) {
        const ranks = new Map(orderedIds.value.map((id, i) => [id, i]))
        const ordered = direction === 1 ? list : [...list].reverse()
        return ordered.find(cell => (ranks.get(cell.lexemeId)! - row) * direction > 0) ?? ordered[0]!
      }
    }
    const start = index < 0 && direction < 0 ? 0 : index
    return list[(start + direction + list.length) % list.length]!
  }

  async function activate() {
    if (collaboration.isActive()) return
    loadDrafts()
    await connect()
  }

  async function deactivate() {
    cancelWindowRequest()
    ++queryGeneration
    loading.value = false
    ++editGeneration
    acquiring.value = null
    const warning = warnings.value
    warnings.value = null
    if (warning) {
      persistEnrichedDraft(drafts.value[addressKey(warning.draft)] ?? warning.draft)
      void release(warning.draft)
    }
    await finish()
    await awaitPendingSaves()
    if (preferenceTimer) {
      clearTimeout(preferenceTimer)
      preferenceTimer = undefined
      void savePreferences()
    }
    await disconnect()
  }

  function resetWorkspace() {
    cancelWindowRequest()
    clearTimeout(preferenceTimer)
    preferenceTimer = undefined
    ++queryGeneration
    ++editGeneration
    columns.value = []
    orderedIds.value = []
    rows.value = []
    windowStart.value = 0
    loading.value = false
    error.value = ''
    writeEnabled.value = false
    orderChanged.value = false
    hiddenColumns.value = []
    savedAt.value = 0
    selected.value = null
    selectedRowMeta.value = null
    selectedCellSnapshot.value = undefined
    editing.value = null
    acquiring.value = null
    pending.value = {}
    conflicts.value = null
    warnings.value = null
    preferences.value = {
      matrixColumns: [],
      display: {},
      references: [],
      favorites: [],
      widths: {},
      presets: [],
      frozenColumnIds: [],
      currentPresetId: null,
      density: 'compact',
    }
    lastQuery.value = workspaceQuery()
    preferencesLoaded = false

    Object.assign(query, workspaceQuery())
    fillColumn.value = ''
    fillResults.clear()
    temporaryColumns.value = []
    matchColumns.value = {}
    resultsStale.value = false
    coverageTotal.value = 0
    staleRows.value.clear()
    preferenceError.value = ''
    queryFailed.value = false
    batch.reset()
    saving.clear()
    currentCells.clear()
    resetWindow()
    resetDrafts()
    resetCollaboration()
  }

  onBeforeUnmount(() => {
    void deactivate()
  })

  return {
    columns,
    orderedIds,
    rows,
    windowStart,
    loading,
    loadingWindow,
    error,
    connected,
    orderChanged,
    access, writeEnabled, canWrite, syncColumns,
    selected,
    selectedRowMeta,
    selectedCellSnapshot,
    editing,
    acquiring,
    drafts,
    pending,
    pendingCount, savedAt,
    conflicts,
    warnings,
    people,
    locks,
    onlineCount,
    commentEvent,
    draftList,
    preferences,
    visibleColumns,
    temporaryColumns, hiddenColumns, matrixColumns, matchColumns, coverageTotal, resultsStale,
    reconnect: collaboration.reconnect,
    query,
    sessionId,
    filterColumns, lastQuery, storageError, retryStorage, preferenceError, queryFailed, staleRows, hits,
    ...batch,
    fromBottom, fillColumn, fillResults, taskColumns, taskFrozen, unsaved: draftStore.unsaved,
    sameCell,
    addressKey,
    cellValue,
    getCell,
    refresh,
    loadWindow,
    loadViewport,
    syncRowCommentCount,
    applyConfirmedChanges,
    changeColumns,
    queuePreferences,
    savePreferences,
    flushPreferencesKeepalive,
    begin,
    select,
    finish,
    parkDraft,
    awaitPendingSaves,
    updateValue,
    retryDraft,
    retryAllDrafts,
    findBlank,
    navigateCell,
    confirmWarnings,
    forgetDraft,
    recoverDraft: persistEnrichedDraft,
    isCellSearchHit,
    findNextHit,
    activate,
    deactivate,
    resetWorkspace,
  }
}
