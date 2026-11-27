import type {
  CellAddress,
  CellLease,
  EditSession,
  WorkspaceCell,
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
const WINDOW_DEBOUNCE_MS = 80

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
  const windowRequests = new Map<
    string,
    {
      promise: Promise<Envelope<WindowData>>
      leaseRevision: number
      controller: AbortController | null
    }
  >()
  const currentCells = new Map<string, WorkspaceCell>()
  let opening: {
    address: CellAddress
    generation: number
    replacement?: string
  } | null = null
  let preferenceTimer: ReturnType<typeof setTimeout> | undefined
  let windowDebounceTimer: ReturnType<typeof setTimeout> | undefined
  let windowCooldownUntil = 0
  let queuedWindowTarget: number | null = null
  let windowController: AbortController | null = null
  let activeWindowRequestKey: string | null = null
  let inFlightWindow: {
    start: number
    requestKey: string
    promise: Promise<void>
  } | null = null
  let queryGeneration = 0
  let windowGeneration = 0
  let editGeneration = 0
  let preferencesLoaded = false

  const visibleColumns = computed(() =>
    preferences.value.matrixColumns
      .map((id) => columns.value.find((c) => c.id === id))
      .filter((c): c is WorkspaceColumn => !!c),
  )

  const getCell = (address: CellAddress) =>
    rows.value.find((row) => row.id === address.lexemeId)?.cells[address.columnId] ??
    currentCells.get(addressKey(address)) ??
    (sameCell(selected.value, address) ? selectedCellSnapshot.value : undefined)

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
      patchCell(address, value, version)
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
      void loadWindow(windowStart.value + 60, true)
    },
    onOrderChanged: () => {
      orderChanged.value = true
    },
    onColumnsChanged: () => {
      void refresh(selected.value?.lexemeId)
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
      currentCells.set(addressKey(address), {
        ...currentCells.get(addressKey(address)),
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

  async function syncRowCommentCount(lexemeId: string, columnId?: string) {
    const targetRow = rows.value.find((row) => row.id === lexemeId)
    if (!targetRow) return
    const targetCols = columnId ? [columnId] : [...preferences.value.matrixColumns]
    if (!targetCols.length) return
    try {
      const res = await $fetch<Envelope<{ rows: WorkspaceRow[] }>>(
        '/api/faanjyut/window',
        {
          method: 'POST',
          body: { ids: [lexemeId], columnIds: targetCols },
        },
      )
      const fresh = res.data.rows[0]
      if (!fresh) return
      rows.value = rows.value.map((row) =>
        row.id !== lexemeId
          ? row
          : {
              ...row,
              cells: {
                ...row.cells,
                ...Object.fromEntries(
                  targetCols
                    .filter((cid) => fresh.cells[cid])
                    .map((cid) => [
                      cid,
                      {
                        ...row.cells[cid],
                        commentCount: fresh.cells[cid]!.commentCount ?? 0,
                      },
                    ]),
                ),
              },
            },
      )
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

  async function loadWindow(index: number, force = false): Promise<void> {
    const queryToken = queryGeneration
    const total = orderedIds.value.length
    if (!total) {
      ++windowGeneration
      rows.value = []
      windowStart.value = 0
      loadingWindow.value = false
      return
    }
    const target = Math.max(0, Math.min(total - 1, index))
    let start = windowStart.value
    const offset = target - start
    if (force || target < start || target >= start + 120) start = target - 60
    else if (offset < 30 && start > 0) start -= 45
    else if (offset >= 90 && start + 120 < total) start += 45
    else {
      if (inFlightWindow && inFlightWindow.start === start) {
        return inFlightWindow.promise
      }
      loadingWindow.value = false
      return
    }
    start = Math.max(0, Math.min(Math.max(0, total - 120), start))
    if (
      (target - start < 30 && start > 0) ||
      (target - start >= 90 && start + 120 < total)
    ) {
      start = Math.max(0, Math.min(Math.max(0, total - 120), target - 60))
    }

    const ids = orderedIds.value.slice(start, start + 120)
    const columnIds = [...preferences.value.matrixColumns]
    const requestKey = JSON.stringify([queryToken, ids, columnIds])

    if (inFlightWindow && inFlightWindow.requestKey === requestKey) {
      return inFlightWindow.promise
    }

    const existing = windowRequests.get(requestKey)
    if (!force && start === windowStart.value && rows.value.length && !existing) {
      loadingWindow.value = false
      return
    }

    if (!force && !existing && Date.now() < windowCooldownUntil) {
      queuedWindowTarget = target
      if (!windowDebounceTimer) {
        windowDebounceTimer = setTimeout(() => {
          windowDebounceTimer = undefined
          const nextTarget = queuedWindowTarget
          queuedWindowTarget = null
          if (nextTarget !== null && queryToken === queryGeneration) {
            void loadWindow(nextTarget, true)
          }
        }, WINDOW_DEBOUNCE_MS)
      }
      return
    }

    if (force) {
      clearTimeout(windowDebounceTimer)
      windowDebounceTimer = undefined
      queuedWindowTarget = null
    }

    const generation = ++windowGeneration
    if (editing.value && !ids.includes(editing.value.lexemeId)) await finish()
    if (generation !== windowGeneration || queryToken !== queryGeneration) return

    const prevStart = windowStart.value
    windowStart.value = start
    loadingWindow.value = true

    const run = async () => {
      let request = windowRequests.get(requestKey)
      let localController: AbortController | null = null
      try {
        if (!request) {
          if (windowController && activeWindowRequestKey !== requestKey) {
            windowController.abort()
            windowController = null
          }
          windowCooldownUntil = Date.now() + WINDOW_DEBOUNCE_MS
          localController =
            typeof AbortController !== 'undefined' ? new AbortController() : null
          windowController = localController
          activeWindowRequestKey = requestKey
          request = {
            promise: $fetch<Envelope<WindowData>>('/api/faanjyut/window', {
              method: 'POST',
              body: { ids, columnIds },
              ...(localController ? { signal: localController.signal } : {}),
            }),
            leaseRevision: collaboration.getLeaseRevision(),
            controller: localController,
          }
          windowRequests.set(requestKey, request)
          const entry = request
          void request.promise
            .finally(() => {
              if (windowRequests.get(requestKey) === entry) {
                windowRequests.delete(requestKey)
              }
              if (windowController === entry.controller) {
                windowController = null
                activeWindowRequestKey = null
              }
            })
            .catch(() => {})
        }
        const res = await request.promise
        if (generation !== windowGeneration || queryToken !== queryGeneration) return
        if (res.data.leases) {
          applyLeaseSnapshot(ids, columnIds, res.data.leases, request.leaseRevision)
        }
        rows.value = res.data.rows
        for (const row of rows.value) {
          for (const [columnId, cell] of Object.entries(row.cells)) {
            const cached = currentCells.get(
              addressKey({ lexemeId: row.id, columnId }),
            )
            if (cached && (cached.version ?? 0) > (cell.version ?? 0)) {
              patchCell(
                { lexemeId: row.id, columnId },
                cellValue(cached),
                cached.version,
                cached.state,
              )
            }
          }
        }
        for (const draft of Object.values(drafts.value)) {
          if (pending.value[addressKey(draft)]) patchCell(draft, draft.value)
        }
        syncSelectionSnapshots(selected.value)
      } catch (cause: any) {
        const aborted =
          cause?.name === 'AbortError' || localController?.signal.aborted
        if (!aborted && generation === windowGeneration && queryToken === queryGeneration) {
          windowStart.value = prevStart
          error.value = extractFaanJyutError(cause, '載入行失敗')
        }
      } finally {
        if (generation === windowGeneration) loadingWindow.value = false
      }
    }

    const promise = run()
    const tracker = { start, requestKey, promise }
    inFlightWindow = tracker
    try {
      await promise
    } finally {
      if (inFlightWindow === tracker) inFlightWindow = null
    }
  }

  async function refresh(anchorId?: string) {
    preserveOpening()
    opening = null
    ++editGeneration
    acquiring.value = null
    const generation = ++queryGeneration
    ++windowGeneration
    clearTimeout(windowDebounceTimer)
    windowDebounceTimer = undefined
    queuedWindowTarget = null
    windowController?.abort()
    windowController = null
    loadingWindow.value = false
    await finish()
    if (generation !== queryGeneration) return
    loading.value = true
    error.value = ''
    try {
      const res = await $fetch<
        Envelope<{
          columns: WorkspaceColumn[]
          orderedIds: string[]
          writeEnabled: boolean
          preferences: WorkspacePreferences
        }>
      >('/api/faanjyut/workspace', {
        query: {
          q: query.q || undefined,
          scope: query.scope,
          cellFilter: query.cellFilter || undefined,
          match: query.match,
          columns: preferencesLoaded
            ? preferences.value.matrixColumns.join(',')
            : undefined,
        },
      })
      if (generation !== queryGeneration) return
      columns.value = res.data.columns
      orderedIds.value = res.data.orderedIds
      writeEnabled.value = res.data.writeEnabled
      if (!preferencesLoaded) {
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
    ++windowGeneration
    acquiring.value = null
    loading.value = false
    loadingWindow.value = false
    await finish()
    if (generation !== queryGeneration) return
    preferences.value.matrixColumns = ids
    preferences.value.frozenColumnIds = (
      frozenIds ?? preferences.value.frozenColumnIds
    ).filter((id) => ids.includes(id))
    if (selected.value && !ids.includes(selected.value.columnId)) {
      selected.value = ids[0] ? { ...selected.value, columnId: ids[0] } : null
      syncSelectionSnapshots(selected.value)
    }
    queuePreferences()
    if (query.cellFilter) await refresh(rows.value[0]?.id)
    else await loadWindow(windowStart.value + 60, true)
  }

  async function release(session: EditSession) {
    try {
      await $fetch('/api/faanjyut/lease', {
        method: 'POST',
        body: { ...session, sessionId: sessionId.value, action: 'release' },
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
            ...session,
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
    clearTimeout(windowDebounceTimer)
    windowDebounceTimer = undefined
    queuedWindowTarget = null
    windowController?.abort()
    windowController = null
    ++queryGeneration
    ++windowGeneration
    loading.value = false
    loadingWindow.value = false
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
    clearTimeout(windowDebounceTimer)
    windowDebounceTimer = undefined
    queuedWindowTarget = null
    clearTimeout(preferenceTimer)
    preferenceTimer = undefined
    windowController?.abort()
    windowController = null
    activeWindowRequestKey = null
    inFlightWindow = null
    windowRequests.clear()
    ++queryGeneration
    ++windowGeneration
    ++editGeneration
    columns.value = []
    orderedIds.value = []
    rows.value = []
    windowStart.value = 0
    loading.value = false
    loadingWindow.value = false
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
