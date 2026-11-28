import type {
  CellAddress,
  CellDraft,
  CellLease,
  CellRange,
  ColumnFilterRule,
  EditSession,
  WorkspaceCell,
  WorkspaceCellChange,
  WorkspaceColumn,
  WorkspaceDensity,
  WorkspacePreferences,
  WorkspaceRow,
  WorkspaceSortBy,
} from '~/types/faanjyut-workspace'
import { extractFaanJyutError } from '~/utils/faanjyutFormat'
import {
  addressKey,
  cellValue,
  sameCell,
  useFaanjyutDrafts,
} from './useFaanjyutDrafts'
import { useFaanjyutCollaboration } from './useFaanjyutCollaboration'

type Envelope<T> = { success: boolean; data: T }
type WindowData = { rows: WorkspaceRow[]; leases?: CellLease[] }
type UndoEntry =
  | {
      kind: 'single'
      address: CellAddress
      previousValue: string
      nextValue: string
      version: number
    }
  | {
      kind: 'batch'
      items: Array<{
        address: CellAddress
        previousValue: string
        nextValue: string
      }>
    }

const WINDOW_SIZE = 120
const WINDOW_MARGIN = 30
const WINDOW_STEP = 45
const ROW_CACHE_LIMIT = 360
const UNDO_LIMIT = 50

export function useFaanjyutWorkspace() {
  const { user } = useAuth()
  const toast = useToast()
  const columns = shallowRef<WorkspaceColumn[]>([])
  const orderedIds = shallowRef<string[]>([])
  const rows = shallowRef<WorkspaceRow[]>([])
  const windowStart = ref(0)
  const loading = ref(false)
  const loadingWindow = ref(false)
  const error = ref('')
  const writeEnabled = ref(false)
  const orderChanged = ref(false)
  const selected = ref<CellAddress | null>(null)
  const selectionRange = ref<CellRange | null>(null)
  const selectedRowMeta = ref<Pick<WorkspaceRow, 'id' | 'sourceKey' | 'representativeChar' | 'definitionRaw'> | null>(null)
  const selectedCellSnapshot = ref<WorkspaceCell | undefined>(undefined)
  const editing = ref<(EditSession & { _acquirePromise?: Promise<boolean> }) | null>(null)
  const acquiring = ref<string | null>(null)
  const pending = ref<Record<string, boolean>>({})
  const conflicts = ref<EditSession | null>(null)
  const warnings = ref<{ draft: EditSession; messages: unknown[] } | null>(null)
  const preferences = ref<WorkspacePreferences>({
    matrixColumns: [],
    widths: {},
    presets: [],
    frozenColumnIds: [],
    currentPresetId: null,
    density: 'compact',
    showGroupHeaders: true,
  })
  const query = reactive<{
    q: string
    scope: 'all' | 'headword' | 'definition' | 'phonetic' | 'key'
    regex: boolean
    cellFilter: '' | 'null' | 'normal' | 'absent' | 'cleared'
    match: 'any' | 'all'
    columnFilters: ColumnFilterRule[]
    columnFilterLogic: 'and' | 'or'
    theme: string
    rowMark: string
    hasComments: boolean
    source: '' | 'platform' | 'import'
    sortBy: WorkspaceSortBy
    sortDir: 'asc' | 'desc'
  }>({
    q: '',
    scope: 'all',
    regex: false,
    cellFilter: '',
    match: 'any',
    columnFilters: [],
    columnFilterLogic: 'and',
    theme: '',
    rowMark: '',
    hasComments: false,
    source: '',
    sortBy: 'matrixOrder',
    sortDir: 'asc',
  })

  const undoStack = ref<UndoEntry[]>([])
  const redoStack = ref<UndoEntry[]>([])
  const saving = new Map<string, Promise<boolean>>()
  const currentCells = new Map<string, Map<string, WorkspaceCell>>()
  const rowCache = new Map<string, WorkspaceRow>()

  let preferenceTimer: ReturnType<typeof setTimeout> | undefined
  let queuedViewportIndex: number | undefined
  let loadedWindow: { revision: number; ordering: string[]; columnIds: string[] } | undefined
  let windowRequest: {
    start: number
    scope: string
    ordering: string[]
    force: boolean
    controller: AbortController
    promise: Promise<void>
  } | null = null
  let queryGeneration = 0
  let rowRevision = 0
  let editGeneration = 0
  let preferencesLoaded = false

  const visibleColumns = computed(() =>
    preferences.value.matrixColumns
      .map((id) => columns.value.find((c) => c.id === id))
      .filter((c): c is WorkspaceColumn => !!c),
  )

  const canUndo = computed(() => undoStack.value.length > 0)
  const canRedo = computed(() => redoStack.value.length > 0)
  const pendingCount = computed(
    () => Object.values(pending.value).filter(Boolean).length,
  )

  function getCell(address: CellAddress) {
    const row = rows.value.find((item) => item.id === address.lexemeId)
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
      error.value = message
    },
  })
  const { drafts, draftList, persistDraft, forgetDraft, loadDrafts, resetDrafts } = draftStore

  function enrichDraftContext(draft: CellDraft): CellDraft {
    const row =
      rows.value.find((item) => item.id === draft.lexemeId) ??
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

  const collaboration = useFaanjyutCollaboration({
    getSelected: () => selected.value,
    getEditing: () => editing.value,
    getWarningDraft: () => warnings.value?.draft ?? null,
    getCellVersion: (address) => getCell(address)?.version ?? -1,
    isPendingCell: (key) => !!pending.value[key],
    onCellPatch: (address, value, version) => {
      patchCell(address, value, version, value === '' ? 'cleared' : undefined)
    },
    onLeaseExpired: (session) => {
      if (
        editing.value?.token !== session.token &&
        warnings.value?.draft.token !== session.token
      ) {
        return
      }
      persistEnrichedDraft({ ...session, error: '編輯權已失效，請重新開啟草稿。' })
      if (editing.value?.token === session.token) editing.value = null
      if (warnings.value?.draft.token === session.token) warnings.value = null
      error.value = '連線中斷或編輯權已失效，文字已保留為草稿。'
    },
    onReconnect: () => {
      if (loadedWindow || windowRequest) {
        ++rowRevision
        void reloadWindow()
      }
    },
    onOrderChanged: () => {
      ++rowRevision
      orderChanged.value = true
    },
    onColumnsChanged: () => {
      void refresh(selected.value?.lexemeId, true)
    },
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

  function cacheRow(row: WorkspaceRow) {
    if (rowCache.has(row.id)) rowCache.delete(row.id)
    rowCache.set(row.id, row)
    if (rowCache.size > ROW_CACHE_LIMIT) {
      const oldestKey = rowCache.keys().next().value
      if (oldestKey) rowCache.delete(oldestKey)
    }
  }

  function syncSelectionSnapshots(address: CellAddress | null) {
    if (!address) {
      selectedRowMeta.value = null
      selectedCellSnapshot.value = undefined
      return
    }
    const row =
      rows.value.find((item) => item.id === address.lexemeId) ??
      rowCache.get(address.lexemeId)
    if (row) {
      selectedRowMeta.value = {
        id: row.id,
        sourceKey: row.sourceKey,
        representativeChar: row.representativeChar,
        definitionRaw: row.definitionRaw,
      }
    } else if (selectedRowMeta.value?.id !== address.lexemeId) {
      selectedRowMeta.value = null
    }
    selectedCellSnapshot.value = getCell(address)
  }

  function patchCell(
    address: CellAddress,
    value: string,
    version?: number,
    explicitState?: string,
  ) {
    const nextState =
      explicitState ?? (value === '_' ? 'absent' : value ? 'normal' : 'null')
    if (version !== undefined) {
      let cells = currentCells.get(address.lexemeId)
      if (!cells) {
        cells = new Map()
        currentCells.set(address.lexemeId, cells)
      }
      cells.set(address.columnId, {
        raw: value,
        state: nextState,
        version,
      })
    }
    rows.value = rows.value.map((row) => {
      if (row.id !== address.lexemeId) return row
      const nextRow: WorkspaceRow = {
        ...row,
        cells: {
          ...row.cells,
          [address.columnId]: {
            ...row.cells[address.columnId],
            raw: value,
            state: nextState,
            ...(version === undefined ? {} : { version }),
          },
        },
      }
      cacheRow(nextRow)
      return nextRow
    })
    if (sameCell(selected.value, address)) {
      selectedCellSnapshot.value = {
        ...getCell(address),
        raw: value,
        state: nextState,
        ...(version === undefined ? {} : { version }),
      }
    }
  }

  function applyConfirmedChanges(changes: WorkspaceCellChange[]) {
    for (const change of changes) {
      if (change.version > (getCell(change)?.version ?? -1)) {
        patchCell(change, change.value, change.version, change.value === '' ? 'cleared' : undefined)
      }
    }
  }

  async function syncRowCommentCount(lexemeId: string, columnId?: string) {
    if (!columnId || !preferences.value.matrixColumns.includes(columnId)) return
    const generation = queryGeneration
    if (windowRequest) await windowRequest.promise
    if (generation !== queryGeneration || !rows.value.some((row) => row.id === lexemeId)) {
      return
    }
    try {
      const res = await $fetch<Envelope<WindowData>>(
        '/api/faanjyut/window',
        {
          method: 'POST',
          body: { ids: [lexemeId], columnIds: [columnId] },
        },
      )
      const fresh = res.data.rows[0]
      if (!fresh || generation !== queryGeneration) return
      const freshCell = fresh.cells[columnId]
      const commentCount = freshCell?.commentCount
      rows.value = rows.value.map((row) => {
        const cell = row.cells[columnId]
        if (row.id !== lexemeId || cell?.commentCount === commentCount) return row
        const nextRow = {
          ...row,
          cells: {
            ...row.cells,
            [columnId]: { ...(cell ?? freshCell), commentCount },
          },
        }
        cacheRow(nextRow)
        return nextRow
      })
    } catch {}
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

  function reloadWindow() {
    return loadWindow(currentWindowTarget(), true)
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

    const revision = rowRevision
    const columnIds = [...preferences.value.matrixColumns]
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
        if (editing.value && !ids.includes(editing.value.lexemeId)) await finish()
        if (controller.signal.aborted || orderedIds.value !== ordering) return
        const leaseRevision = collaboration.getLeaseRevision()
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

  async function refresh(anchorId?: string, includeColumns = false) {
    ++editGeneration
    acquiring.value = null
    const generation = ++queryGeneration
    cancelWindowRequest()
    loading.value = true
    await finish()
    if (generation !== queryGeneration) return
    error.value = ''
    try {
      const res = await $fetch<
        Envelope<{
          columns?: WorkspaceColumn[]
          orderedIds: string[]
          writeEnabled: boolean
          preferences?: Partial<WorkspacePreferences>
        }>
      >('/api/faanjyut/workspace', {
        query: {
          q: query.q || undefined,
          scope: query.q ? query.scope : undefined,
          regex: query.q && query.regex ? 'true' : undefined,
          cellFilter: query.cellFilter || undefined,
          match: query.cellFilter ? query.match : undefined,
          columnFilters: query.columnFilters.length
            ? JSON.stringify(query.columnFilters)
            : undefined,
          columnFilterLogic: query.columnFilters.length
            ? query.columnFilterLogic
            : undefined,
          theme: query.theme || undefined,
          rowMark: query.rowMark || undefined,
          hasComments: query.hasComments ? 'true' : undefined,
          source: query.source || undefined,
          sortBy: query.sortBy !== 'matrixOrder' ? query.sortBy : undefined,
          sortDir: query.sortBy !== 'matrixOrder' || query.sortDir !== 'asc' ? query.sortDir : undefined,
          columns:
            query.cellFilter && preferencesLoaded
              ? preferences.value.matrixColumns.join(',')
              : undefined,
          view: preferencesLoaded && !includeColumns ? 'rows' : undefined,
        },
      })
      if (generation !== queryGeneration) return
      if (res.data.columns) columns.value = res.data.columns
      orderedIds.value = res.data.orderedIds
      writeEnabled.value = res.data.writeEnabled
      if (!preferencesLoaded && res.data.preferences) {
        preferences.value = {
          ...preferences.value,
          ...res.data.preferences,
          density: res.data.preferences.density || 'compact',
          showGroupHeaders: res.data.preferences.showGroupHeaders ?? true,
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
      error.value = extractFaanJyutError(cause)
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
    } catch (cause) {
      toast.add({
        title: '偏好設定未儲存',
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
    const filterChanged =
      query.cellFilter &&
      (previousIds.length !== ids.length || ids.some((id) => !previousIds.includes(id)))
    preferences.value.matrixColumns = ids
    preferences.value.frozenColumnIds = (
      frozenIds ?? preferences.value.frozenColumnIds
    ).filter((id) => ids.includes(id))
    if (selected.value && !ids.includes(selected.value.columnId)) {
      selected.value = ids[0] ? { ...selected.value, columnId: ids[0] } : null
      syncSelectionSnapshots(selected.value)
    }
    queuePreferences()
    if (filterChanged) await refresh(rows.value[0]?.id)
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

  async function begin(
    address: CellAddress,
    replacement?: string,
    restore = false,
  ) {
    selected.value = address
    syncSelectionSnapshots(address)
    publishSelection()
    if (
      !writeEnabled.value ||
      !columns.value.find((c) => c.id === address.columnId)?.canEdit
    ) {
      return
    }
    if (sameCell(editing.value, address)) {
      if (replacement !== undefined) {
        updateValue(editing.value!.value + replacement)
      }
      return
    }

    const peer = locks.value[addressKey(address)]
    if (peer && peer.sessionId !== sessionId.value) {
      toast.add({
        title: `${peer.name || '協作者'}正在編輯此格`,
        color: 'warning',
      })
      return
    }

    await finish()
    await saving.get(addressKey(address))

    if (warnings.value) return
    if (!navigator.onLine) {
      const current = getCell(address)
      const baseValue = cellValue(current)
      persistEnrichedDraft({
        ...address,
        value: replacement ?? baseValue,
        baseValue,
        baseVersion: current?.version ?? 0,
        updatedAt: Date.now(),
        error: '離線狀態，草稿已本地保存。',
      })
      toast.add({
        title: '離線期間已保存為草稿，連線後可一鍵重試。',
        color: 'warning',
      })
      return
    }

    const generation = ++editGeneration
    const current = getCell(address)
    const initialBaseValue = cellValue(current)
    const initialBaseVersion = current?.version ?? 0
    const previousDraft = drafts.value[addressKey(address)]
    const initialVal =
      previousDraft && !(replacement === previousDraft.value && !restore)
        ? previousDraft.value + (restore ? '' : (replacement ?? ''))
        : (replacement ?? initialBaseValue)

    const session: EditSession & { _acquirePromise?: Promise<boolean> } = {
      ...address,
      token: '',
      expiresAt: new Date(Date.now() + 25000).toISOString(),
      baseValue: initialBaseValue,
      baseVersion: initialBaseVersion,
      value: initialVal,
      updatedAt: Date.now(),
    }

    editing.value = session
    if (session.value !== session.baseValue) {
      persistEnrichedDraft(session)
    }

    const acquireTask = (async () => {
      acquiring.value = addressKey(address)
      try {
        const result = await $fetch<
          Envelope<{
            token: string
            expiresAt: string
            value?: string
            version?: number
          }>
        >('/api/faanjyut/lease', {
          method: 'POST',
          body: { ...address, sessionId: sessionId.value, action: 'acquire' },
        })
        const srvBaseValue = result.data.value ?? initialBaseValue
        const srvBaseVersion = result.data.version ?? initialBaseVersion

        if (
          generation !== editGeneration ||
          !sameCell(editing.value, address) ||
          !collaboration.isActive()
        ) {
          if (editing.value && sameCell(editing.value, address)) {
            editing.value.token = result.data.token
            editing.value.expiresAt = result.data.expiresAt
          } else {
            await release({ ...session, ...result.data })
          }
          return false
        }

        patchCell(
          address,
          srvBaseValue,
          srvBaseVersion,
          srvBaseValue === '' && current?.state === 'cleared' ? 'cleared' : undefined,
        )

        session.token = result.data.token
        session.expiresAt = result.data.expiresAt
        session.baseValue = srvBaseValue
        session.baseVersion = srvBaseVersion

        if (
          previousDraft &&
          previousDraft.baseVersion !== srvBaseVersion &&
          previousDraft.baseValue !== srvBaseValue &&
          previousDraft.value !== srvBaseValue
        ) {
          const conflicted: EditSession = {
            ...session,
            baseValue: previousDraft.baseValue,
            baseVersion: previousDraft.baseVersion,
            value: session.value,
          }
          persistEnrichedDraft(conflicted)
          conflicts.value = conflicted
          editing.value = null
          await release(session)
          applyRemote(session)
          return false
        }

        if (session.value === initialBaseValue && srvBaseValue !== initialBaseValue) {
          session.value = srvBaseValue
        }
        return true
      } catch (cause) {
        const owner = (cause as any)?.data?.data?.owner
        if (owner?.userId && owner?.sessionId && owner?.expiresAt) {
          updateLease({ ...address, ...owner }, 'acquire')
        }
        if (sameCell(editing.value, address) && generation === editGeneration) {
          const typed = editing.value!.value
          editing.value = null
          if (typed !== initialBaseValue) {
            persistEnrichedDraft({
              ...session,
              value: typed,
              error: owner?.name
                ? `${owner.name} 正在編輯此格`
                : extractFaanJyutError(cause),
            })
          }
          toast.add({
            title: '未能鎖定此格',
            description: owner?.name
              ? `${owner.name} 正在編輯，你的輸入已保留為草稿`
              : extractFaanJyutError(cause),
            color: 'warning',
          })
        }
        return false
      } finally {
        if (acquiring.value === addressKey(address)) acquiring.value = null
      }
    })()

    session._acquirePromise = acquireTask
  }

  function updateValue(value: string) {
    if (!editing.value) return
    editing.value.value = value
    editing.value.updatedAt = Date.now()
    persistEnrichedDraft(editing.value)
  }

  function pushUndo(entry: UndoEntry) {
    undoStack.value.push(entry)
    if (undoStack.value.length > UNDO_LIMIT) undoStack.value.shift()
    redoStack.value = []
  }

  async function submit(
    session: EditSession & { _acquirePromise?: Promise<boolean> },
    acknowledge = false,
    recordUndo = true,
  ): Promise<boolean> {
    if (!session.token && session._acquirePromise) {
      const ok = await session._acquirePromise
      if (!ok || !session.token) return false
    }
    const key = addressKey(session)
    const mutationId = session.mutationId ?? crypto.randomUUID()
    const draft = { ...session, mutationId }
    if (!drafts.value[key] || drafts.value[key]?.value === draft.value) {
      persistEnrichedDraft(draft)
    }
    pending.value[key] = true
    patchCell(session, session.value)
    try {
      const res = await $fetch<Envelope<{ value: string; version: number }>>(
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
      const clearedState =
        res.data.value === '' && session.baseValue !== '' ? 'cleared' : undefined
      patchCell(session, res.data.value, res.data.version, clearedState)
      if (drafts.value[key]?.mutationId === mutationId) forgetDraft(session)
      if (
        recordUndo &&
        res.data.value !== session.baseValue &&
        res.data.version !== session.baseVersion
      ) {
        pushUndo({
          kind: 'single',
          address: { lexemeId: session.lexemeId, columnId: session.columnId },
          previousValue: session.baseValue,
          nextValue: res.data.value,
          version: res.data.version,
        })
      }
      return true
    } catch (cause: any) {
      const details =
        cause?.data?.data ?? cause?.data ?? cause?.response?._data?.data
      const savedDraft = drafts.value[key]
      const retained =
        savedDraft && savedDraft.mutationId !== mutationId ? savedDraft : draft
      if (details?.warnings?.length) {
        persistEnrichedDraft({ ...retained, error: '請檢查義項引用。' })
        warnings.value = { draft, messages: details.warnings }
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
            conflicts.value = retained as EditSession
          } catch {
            error.value = '未能載入目前值，草稿已保留。'
          }
        } else {
          patchCell(session, session.baseValue, session.baseVersion)
        }
        toast.add({
          title: '文字已保留為草稿',
          description: extractFaanJyutError(cause),
          color: 'error',
        })
        await release(session)
      }
      if (details?.warnings?.length) {
        patchCell(session, session.baseValue, session.baseVersion)
      }
      return false
    } finally {
      pending.value[key] = false
      applyRemote(session)
    }
  }

  async function finish(cancel = false, recordUndo = true) {
    const session = editing.value
    if (!session) return true
    editing.value = null
    if (cancel || session.value === session.baseValue) {
      forgetDraft(session)
      if (session._acquirePromise) await session._acquirePromise.catch(() => false)
      await release(session)
      applyRemote(session)
      return true
    }
    return saveSession(session, false, recordUndo)
  }

  async function awaitPendingSaves() {
    if (!saving.size) return
    await Promise.allSettled([...saving.values()])
  }

  async function saveSession(
    session: EditSession & { _acquirePromise?: Promise<boolean> },
    acknowledge: boolean,
    recordUndo = true,
  ) {
    const key = addressKey(session)
    const task = submit(session, acknowledge, recordUndo)
    saving.set(key, task)
    try {
      return await task
    } finally {
      if (saving.get(key) === task) saving.delete(key)
    }
  }

  async function confirmWarnings(accept: boolean) {
    const dialog = warnings.value
    if (!dialog) return
    warnings.value = null
    if (accept) {
      await saveSession(dialog.draft, true)
    } else {
      persistEnrichedDraft({
        ...(drafts.value[addressKey(dialog.draft)] ?? dialog.draft),
        error: '請檢查義項引用。',
      })
      await release(dialog.draft)
      applyRemote(dialog.draft)
    }
  }

  async function batchEdit(
    items: Array<{ lexemeId: string; columnId: string; value: string }>,
    recordUndo = true,
  ): Promise<boolean> {
    if (!items.length || !writeEnabled.value) return false
    await finish()
    const keys = items.map((i) => addressKey(i))
    for (const k of keys) pending.value[k] = true
    try {
      const res = await $fetch<
        Envelope<{
          updated: Array<{
            lexemeId: string
            columnId: string
            value: string
            previousValue: string
            version: number
          }>
          skipped: Array<{ lexemeId: string; columnId: string; reason: string }>
        }>
      >('/api/faanjyut/batch-edit', {
        method: 'POST',
        body: { sessionId: sessionId.value, items },
      })
      for (const item of res.data.updated) {
        const clearedState =
          item.value === '' && item.previousValue !== '' ? 'cleared' : undefined
        patchCell(
          { lexemeId: item.lexemeId, columnId: item.columnId },
          item.value,
          item.version,
          clearedState,
        )
        forgetDraft({ lexemeId: item.lexemeId, columnId: item.columnId })
      }
      if (recordUndo && res.data.updated.length) {
        pushUndo({
          kind: 'batch',
          items: res.data.updated.map((u) => ({
            address: { lexemeId: u.lexemeId, columnId: u.columnId },
            previousValue: u.previousValue,
            nextValue: u.value,
          })),
        })
      }
      if (res.data.skipped.length) {
        toast.add({
          title: `已更新 ${res.data.updated.length} 格，略過 ${res.data.skipped.length} 格`,
          description: res.data.skipped[0]?.reason,
          color: 'warning',
        })
      } else if (res.data.updated.length > 1) {
        toast.add({
          title: `已更新 ${res.data.updated.length} 格`,
          color: 'success',
        })
      }
      return res.data.updated.length > 0
    } catch (cause) {
      toast.add({
        title: '批量更新失敗',
        description: extractFaanJyutError(cause),
        color: 'error',
      })
      return false
    } finally {
      for (const k of keys) pending.value[k] = false
    }
  }

  async function retryDraft(draft: CellDraft) {
    await begin(draft, undefined, true)
    if (editing.value && sameCell(editing.value, draft)) {
      updateValue(draft.value)
      return await finish()
    }
    return false
  }

  async function retryAllDrafts() {
    const list = [...draftList.value]
    let okCount = 0
    for (const draft of list) {
      const ok = await retryDraft(draft)
      if (ok) okCount++
    }
    if (okCount > 0) {
      toast.add({ title: `已儲存 ${okCount} 條草稿`, color: 'success' })
    }
  }

  function setSelectionRange(range: CellRange | null) {
    selectionRange.value = range
  }

  function getSelectedRangeCells(orderedCols?: WorkspaceColumn[]): CellAddress[] {
    const cols = orderedCols ?? visibleColumns.value
    const ids = orderedIds.value
    const range = selectionRange.value
    if (!range) {
      return selected.value ? [selected.value] : []
    }
    const r1 = ids.indexOf(range.anchor.lexemeId)
    const r2 = ids.indexOf(range.focus.lexemeId)
    const c1 = cols.findIndex((c) => c.id === range.anchor.columnId)
    const c2 = cols.findIndex((c) => c.id === range.focus.columnId)
    if (r1 < 0 || r2 < 0 || c1 < 0 || c2 < 0) {
      return selected.value ? [selected.value] : []
    }
    const rMin = Math.min(r1, r2)
    const rMax = Math.max(r1, r2)
    const cMin = Math.min(c1, c2)
    const cMax = Math.max(c1, c2)
    const result: CellAddress[] = []
    for (let r = rMin; r <= rMax; r++) {
      for (let c = cMin; c <= cMax; c++) {
        result.push({ lexemeId: ids[r]!, columnId: cols[c]!.id })
      }
    }
    return result
  }

  const selectionStats = computed(() => {
    const cells = getSelectedRangeCells()
    let filled = 0
    let empty = 0
    for (const addr of cells) {
      const val = cellValue(getCell(addr))
      if (val && val !== '_') filled++
      else empty++
    }
    return { total: cells.length, filled, empty }
  })

  async function select(address: CellAddress, extendRange = false) {
    ++editGeneration
    acquiring.value = null
    if (!sameCell(editing.value, address)) await finish()
    const prev = selected.value
    selected.value = address
    if (extendRange && prev) {
      selectionRange.value = {
        anchor: selectionRange.value?.anchor ?? prev,
        focus: address,
      }
    } else {
      selectionRange.value = null
    }
    syncSelectionSnapshots(address)
    publishSelection()
  }

  async function navigateCell(
    dx: number,
    dy: number,
    enterEdit = false,
    orderedCols?: WorkspaceColumn[],
    extendRange = false,
  ) {
    const ids = orderedIds.value
    const cols = orderedCols ?? visibleColumns.value
    if (!ids.length || !cols.length) return
    let row = Math.max(0, ids.indexOf(selected.value?.lexemeId ?? ids[0]!))
    let col = Math.max(
      0,
      cols.findIndex((c) => c.id === selected.value?.columnId),
    )
    if (enterEdit) {
      const direction = dx < 0 ? -1 : 1
      let position = row * cols.length + col + direction
      while (position >= 0 && position < ids.length * cols.length) {
        if (cols[position % cols.length]?.canEdit) break
        position += direction
      }
      if (position < 0 || position >= ids.length * cols.length) {
        await finish()
        return
      }
      row = Math.floor(position / cols.length)
      col = position % cols.length
    } else {
      row = Math.max(0, Math.min(ids.length - 1, row + dy))
      col = Math.max(0, Math.min(cols.length - 1, col + dx))
    }
    const address = { lexemeId: ids[row]!, columnId: cols[col]!.id }
    await select(address, extendRange)
    await loadWindow(row)
    if (enterEdit && sameCell(selected.value, address)) await begin(address)
  }

  async function undo() {
    const entry = undoStack.value.pop()
    if (!entry) return
    if (entry.kind === 'batch') {
      const ok = await batchEdit(
        entry.items.map((item) => ({
          lexemeId: item.address.lexemeId,
          columnId: item.address.columnId,
          value: item.previousValue,
        })),
        false,
      )
      if (ok) {
        redoStack.value.push(entry)
      } else {
        undoStack.value.push(entry)
      }
      return
    }
    await loadWindow(
      Math.max(0, orderedIds.value.indexOf(entry.address.lexemeId)),
      true,
    )
    await begin(entry.address)
    if (!editing.value) {
      undoStack.value.push(entry)
      return
    }
    if (editing.value._acquirePromise) await editing.value._acquirePromise
    if (!editing.value) {
      undoStack.value.push(entry)
      return
    }
    if (editing.value.baseVersion !== entry.version) {
      await finish(true)
      undoStack.value.push(entry)
      toast.add({
        title: '此格已有後續修改，請在編輯歷史比較後還原。',
        color: 'warning',
      })
      return
    }
    updateValue(entry.previousValue)
    const ok = await finish(false, false)
    if (ok) {
      const nextVersion = getCell(entry.address)?.version ?? entry.version + 1
      redoStack.value.push({ ...entry, version: nextVersion })
    } else {
      undoStack.value.push(entry)
    }
  }

  async function redo() {
    const entry = redoStack.value.pop()
    if (!entry) return
    if (entry.kind === 'batch') {
      const ok = await batchEdit(
        entry.items.map((item) => ({
          lexemeId: item.address.lexemeId,
          columnId: item.address.columnId,
          value: item.nextValue,
        })),
        false,
      )
      if (ok) undoStack.value.push(entry)
      else redoStack.value.push(entry)
      return
    }
    await loadWindow(
      Math.max(0, orderedIds.value.indexOf(entry.address.lexemeId)),
      true,
    )
    await begin(entry.address)
    if (!editing.value) {
      redoStack.value.push(entry)
      return
    }
    if (editing.value._acquirePromise) await editing.value._acquirePromise
    if (!editing.value) {
      redoStack.value.push(entry)
      return
    }
    if (editing.value.baseVersion !== entry.version) {
      await finish(true)
      redoStack.value.push(entry)
      toast.add({
        title: '此格已有後續修改，無法重做。',
        color: 'warning',
      })
      return
    }
    updateValue(entry.nextValue)
    const ok = await finish(false, false)
    if (ok) {
      const nextVersion = getCell(entry.address)?.version ?? entry.version + 1
      undoStack.value.push({ ...entry, version: nextVersion })
    } else {
      redoStack.value.push(entry)
    }
  }

  const searchMatcher = computed<((text: string) => boolean) | null>(() => {
    const q = query.q.trim()
    if (!q) return null
    if (query.regex) {
      try {
        const re = new RegExp(q, 'i')
        return (text: string) => re.test(text)
      } catch {
        return null
      }
    }
    const lower = q.toLowerCase()
    return (text: string) => text.toLowerCase().includes(lower)
  })

  function isCellSearchHit(row: WorkspaceRow, column: WorkspaceColumn): boolean {
    const match = searchMatcher.value
    if (!match) return false
    const cell = row.cells[column.id]
    const val = cell?.raw ?? ''
    if (!val) return false
    if (query.scope === 'key') return match(row.sourceKey || row.id)
    if (query.scope === 'definition') {
      return column.sourceColumnLetter === 'CZ' && match(val)
    }
    if (query.scope === 'headword') {
      return (
        ['J', 'K', 'DQ'].includes(column.sourceColumnLetter || '') && match(val)
      )
    }
    if (query.scope === 'phonetic') {
      return (
        (['domestic', 'external'].includes(column.sourceRole) ||
          column.sourceColumnLetter === 'A') &&
        match(val)
      )
    }
    return match(val)
  }

  function findNextHit(
    direction: 1 | -1,
    orderedCols?: WorkspaceColumn[],
  ): CellAddress | null {
    const cols = orderedCols ?? visibleColumns.value
    const loadedRows = rows.value
    if (!cols.length || !loadedRows.length || !searchMatcher.value) return null
    const hits: CellAddress[] = []
    for (const row of loadedRows) {
      for (const col of cols) {
        if (isCellSearchHit(row, col)) {
          hits.push({ lexemeId: row.id, columnId: col.id })
        }
      }
    }
    if (!hits.length) return null
    const curIdx = selected.value
      ? hits.findIndex((h) => sameCell(h, selected.value))
      : -1
    if (curIdx < 0) return direction > 0 ? hits[0]! : hits[hits.length - 1]!
    return hits[(curIdx + direction + hits.length) % hits.length]!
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
    loadedWindow = undefined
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
    selected.value = null
    selectionRange.value = null
    selectedRowMeta.value = null
    selectedCellSnapshot.value = undefined
    editing.value = null
    acquiring.value = null
    pending.value = {}
    conflicts.value = null
    warnings.value = null
    preferences.value = {
      matrixColumns: [],
      widths: {},
      presets: [],
      frozenColumnIds: [],
      currentPresetId: null,
      density: 'compact',
      showGroupHeaders: true,
    }
    preferencesLoaded = false
    query.q = ''
    query.scope = 'all'
    query.regex = false
    query.cellFilter = ''
    query.match = 'any'
    query.columnFilters = []
    query.columnFilterLogic = 'and'
    query.theme = ''
    query.rowMark = ''
    query.hasComments = false
    query.source = ''
    query.sortBy = 'matrixOrder'
    query.sortDir = 'asc'
    undoStack.value = []
    redoStack.value = []
    saving.clear()
    currentCells.clear()
    rowCache.clear()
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
    writeEnabled,
    selected,
    selectionRange,
    selectionStats,
    selectedRowMeta,
    selectedCellSnapshot,
    editing,
    acquiring,
    drafts,
    pending,
    pendingCount,
    conflicts,
    warnings,
    people,
    locks,
    onlineCount,
    commentEvent,
    draftList,
    preferences,
    visibleColumns,
    query,
    sessionId,
    canUndo,
    canRedo,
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
    setSelectionRange,
    getSelectedRangeCells,
    finish,
    awaitPendingSaves,
    updateValue,
    batchEdit,
    retryDraft,
    retryAllDrafts,
    navigateCell,
    undo,
    redo,
    confirmWarnings,
    forgetDraft,
    isCellSearchHit,
    findNextHit,
    activate,
    deactivate,
    resetWorkspace,
  }
}
