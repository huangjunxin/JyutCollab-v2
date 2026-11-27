import type {
  CellAddress,
  CellLease,
  EditSession,
  WorkspaceCell,
  WorkspaceCellChange,
  WorkspaceColumn,
  WorkspacePreferences,
  WorkspaceRow,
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
const WINDOW_SIZE = 120
const WINDOW_MARGIN = 30
const WINDOW_STEP = 45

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
  const selectedRowMeta = ref<Pick<WorkspaceRow, 'id' | 'sourceKey' | 'representativeChar'> | null>(null)
  const selectedCellSnapshot = ref<WorkspaceCell | undefined>(undefined)
  const editing = ref<EditSession | null>(null)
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
  })
  const query = reactive({ q: '', scope: 'all', cellFilter: '', match: 'any' })

  const undoStack: Array<{
    address: CellAddress
    value: string
    version: number
  }> = []
  const saving = new Map<string, Promise<boolean>>()
  const currentCells = new Map<string, Map<string, WorkspaceCell>>()
  let opening: {
    address: CellAddress
    generation: number
    replacement?: string
  } | null = null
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

  function getCell(address: CellAddress) {
    const row = rows.value.find((item) => item.id === address.lexemeId)
    if (row) return row.cells[address.columnId]
    return currentCells.get(address.lexemeId)?.get(address.columnId) ??
      (sameCell(selected.value, address) ? selectedCellSnapshot.value : undefined)
  }

  const draftStore = useFaanjyutDrafts({
    getUserId: () => user.value?.id,
    onStorageError: (message) => {
      error.value = message
    },
  })
  const { drafts, draftList, persistDraft, forgetDraft, loadDrafts, resetDrafts } = draftStore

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
      persistDraft({ ...session, error: '編輯權已失效，請重新開啟草稿。' })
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

  function syncSelectionSnapshots(address: CellAddress | null) {
    if (!address) {
      selectedRowMeta.value = null
      selectedCellSnapshot.value = undefined
      return
    }
    const row = rows.value.find((item) => item.id === address.lexemeId)
    if (row) {
      selectedRowMeta.value = {
        id: row.id,
        sourceKey: row.sourceKey,
        representativeChar: row.representativeChar,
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
    rows.value = rows.value.map((row) =>
      row.id !== address.lexemeId
        ? row
        : {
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
          },
    )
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
        return {
          ...row,
          cells: {
            ...row.cells,
            [columnId]: { ...(cell ?? freshCell), commentCount },
          },
        }
      })
    } catch {}
  }

  function preserveOpening() {
    if (!opening || opening.replacement === undefined) return
    const cell = getCell(opening.address)
    const old = drafts.value[addressKey(opening.address)]
    const value =
      old?.value === opening.replacement
        ? old.value
        : (old?.value ?? '') + opening.replacement
    persistDraft({
      ...opening.address,
      value,
      baseValue: old?.baseValue ?? cellValue(cell),
      baseVersion: old?.baseVersion ?? cell?.version ?? 0,
      updatedAt: Date.now(),
      error: '文字已保留，請重新開啟草稿。',
    })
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
    return queuedViewportIndex ?? (start + WINDOW_SIZE / 2)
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
    const retainedIds = new Set(reuseRows && !addedColumns.length
      ? rows.value.map((row) => row.id)
      : [])
    const requestedIds = ids.filter((id) => !retainedIds.has(id))
    const requestedColumns = sameRange ? addedColumns : columnIds
    const controller = new AbortController()
    loadingWindow.value = true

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
    preserveOpening()
    opening = null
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
          preferences?: WorkspacePreferences
        }>
      >('/api/faanjyut/workspace', {
        query: {
          q: query.q || undefined,
          scope: query.q ? query.scope : undefined,
          cellFilter: query.cellFilter || undefined,
          match: query.cellFilter ? query.match : undefined,
          columns: query.cellFilter && preferencesLoaded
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
        preferences.value = { ...preferences.value, ...res.data.preferences }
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
        title: '偏好設定未保存',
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
    preserveOpening()
    opening = null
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
    const filterChanged = query.cellFilter &&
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
    if (opening && sameCell(opening.address, address)) {
      if (replacement !== undefined) {
        opening.replacement = (opening.replacement ?? '') + replacement
      }
      return
    }
    preserveOpening()
    const generation = ++editGeneration
    const request = (opening = { address, generation, replacement })
    acquiring.value = addressKey(address)
    await finish()
    await saving.get(addressKey(address))
    if (generation !== editGeneration) return
    if (warnings.value) {
      preserveOpening()
      opening = null
      acquiring.value = null
      return
    }
    if (!navigator.onLine) {
      preserveOpening()
      opening = null
      acquiring.value = null
      toast.add({
        title: '離線期間請保留草稿，連線後再編輯。',
        color: 'warning',
      })
      return
    }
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
      const current = getCell(address)
      const baseValue = result.data.value ?? cellValue(current)
      const baseVersion = result.data.version ?? current?.version ?? 0
      const previousDraft = drafts.value[addressKey(address)]
      const session: EditSession = {
        ...address,
        ...result.data,
        baseValue,
        baseVersion,
        value: request.replacement ?? baseValue,
        updatedAt: Date.now(),
      }
      if (generation !== editGeneration || !collaboration.isActive()) {
        await release(session)
        return
      }
      patchCell(
        address,
        baseValue,
        baseVersion,
        baseValue === '' && current?.state === 'cleared' ? 'cleared' : undefined,
      )
      if (
        previousDraft &&
        !(request.replacement === previousDraft.value && !restore)
      ) {
        const restored = {
          ...previousDraft,
          value:
            previousDraft.value + (restore ? '' : (request.replacement ?? '')),
          updatedAt: Date.now(),
        }
        if (
          previousDraft.baseVersion !== baseVersion &&
          previousDraft.baseValue !== baseValue &&
          previousDraft.value !== baseValue
        ) {
          persistDraft(restored)
          conflicts.value = restored as EditSession
          await release(session)
          applyRemote(session)
          return
        }
        session.value = restored.value
      }
      editing.value = session
      persistDraft(session)
    } catch (cause) {
      if (generation === editGeneration) {
        preserveOpening()
        const owner = (cause as any)?.data?.data?.owner
        if (owner?.userId && owner?.sessionId && owner?.expiresAt) {
          updateLease({ ...address, ...owner }, 'acquire')
        }
        toast.add({
          title: '未能進入編輯',
          description: owner?.name
            ? `${owner.name} 正在編輯此格`
            : extractFaanJyutError(cause),
          color: 'warning',
        })
      }
    } finally {
      if (opening === request) opening = null
      if (generation === editGeneration) acquiring.value = null
    }
  }

  function updateValue(value: string) {
    if (!editing.value) return
    editing.value.value = value
    editing.value.updatedAt = Date.now()
    persistDraft(editing.value)
  }

  async function submit(
    session: EditSession,
    acknowledge = false,
    recordUndo = true,
  ): Promise<boolean> {
    const key = addressKey(session)
    const mutationId = session.mutationId ?? crypto.randomUUID()
    const draft = { ...session, mutationId }
    if (!drafts.value[key] || drafts.value[key]?.value === draft.value) {
      persistDraft(draft)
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
        session.value !== session.baseValue &&
        res.data.version !== session.baseVersion
      ) {
        undoStack.push({
          address: { lexemeId: session.lexemeId, columnId: session.columnId },
          value: session.baseValue,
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
        persistDraft({ ...retained, error: '請檢查義項引用。' })
        warnings.value = { draft, messages: details.warnings }
      } else {
        persistDraft({ ...retained, error: extractFaanJyutError(cause) })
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
    session: EditSession,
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
      persistDraft({
        ...(drafts.value[addressKey(dialog.draft)] ?? dialog.draft),
        error: '請檢查義項引用。',
      })
      await release(dialog.draft)
      applyRemote(dialog.draft)
    }
  }

  async function select(address: CellAddress) {
    preserveOpening()
    opening = null
    ++editGeneration
    acquiring.value = null
    if (!sameCell(editing.value, address)) void finish()
    selected.value = address
    syncSelectionSnapshots(address)
    publishSelection()
  }

  async function navigateCell(
    dx: number,
    dy: number,
    enterEdit = false,
    orderedCols?: WorkspaceColumn[],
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
    await select(address)
    await loadWindow(row)
    if (enterEdit && sameCell(selected.value, address)) await begin(address)
  }

  async function undo() {
    const operation = undoStack.pop()
    if (!operation) return
    await loadWindow(
      Math.max(0, orderedIds.value.indexOf(operation.address.lexemeId)),
      true,
    )
    await begin(operation.address)
    if (!editing.value) {
      undoStack.push(operation)
      return
    }
    if (editing.value.baseVersion !== operation.version) {
      await finish(true)
      undoStack.push(operation)
      toast.add({
        title: '此格已有後續修改，請在變更記錄比較後恢復。',
        color: 'warning',
      })
      return
    }
    updateValue(operation.value)
    if (!(await finish(false, false))) undoStack.push(operation)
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
    preserveOpening()
    opening = null
    ++editGeneration
    acquiring.value = null
    const warning = warnings.value
    warnings.value = null
    if (warning) {
      persistDraft(drafts.value[addressKey(warning.draft)] ?? warning.draft)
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
    selectedRowMeta.value = null
    selectedCellSnapshot.value = undefined
    editing.value = null
    acquiring.value = null
    opening = null
    pending.value = {}
    conflicts.value = null
    warnings.value = null
    preferences.value = {
      matrixColumns: [],
      widths: {},
      presets: [],
      frozenColumnIds: [],
      currentPresetId: null,
    }
    preferencesLoaded = false
    query.q = ''
    query.scope = 'all'
    query.cellFilter = ''
    query.match = 'any'
    undoStack.length = 0
    saving.clear()
    currentCells.clear()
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
    selectedRowMeta,
    selectedCellSnapshot,
    editing,
    acquiring,
    drafts,
    pending,
    conflicts,
    warnings,
    people,
    locks,
    onlineCount,
    draftList,
    preferences,
    visibleColumns,
    query,
    sessionId,
    commentEvent,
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
    awaitPendingSaves,
    updateValue,
    navigateCell,
    undo,
    confirmWarnings,
    forgetDraft,
    activate,
    deactivate,
    resetWorkspace,
  }
}
