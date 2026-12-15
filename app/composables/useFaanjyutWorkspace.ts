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
import { useFaanjyutBatch } from './useFaanjyutBatch'
import { useFaanjyutWindow } from './useFaanjyutWindow'

type Envelope<T> = { success: boolean; data: T }
type WindowData = { rows: WorkspaceRow[]; leases?: CellLease[] }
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
  const editing = ref<EditSession | null>(null)
  const acquiring = ref<string | null>(null)
  const pending = ref<Record<string, boolean>>({})
  const conflicts = ref<EditSession | null>(null)
  const warnings = ref<{ draft: EditSession; messages: string[] } | null>(null)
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
    preferences.value.matrixColumns
      .map((id) => columns.value.find((c) => c.id === id))
      .filter((c): c is WorkspaceColumn => !!c),
  )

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
      error.value = message
    },
  })
  const { drafts, draftList, storageError, persistDraft, forgetDraft, loadDrafts, resetDrafts } = draftStore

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
    onCellPatch: (address, value, version, state) => {
      patchCell(address, value, version, state ?? (value === '' ? 'cleared' : undefined))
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
      if (hasWindow()) {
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
    const row =
      rowIndex.value.get(address.lexemeId) ??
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

  function patchCells(changes: Array<CellAddress & { value: string; version?: number; state?: string }>) {
    const changed = new Map<string, WorkspaceRow>()
    for (const change of changes) {
      const { lexemeId, columnId, value, version } = change
      const state = change.state ?? (value === '_' ? 'absent' : value ? 'normal' : 'cleared')
      const delta = { raw: value, state, ...(version === undefined ? {} : { version }) }
      if (version !== undefined) {
        const cells = currentCells.get(lexemeId) ?? new Map<string, WorkspaceCell>()
        cells.set(columnId, delta)
        currentCells.set(lexemeId, cells)
      }
      const old = rowIndex.value.get(lexemeId) ?? rowCache.get(lexemeId)
      if (!old) continue
      const row = changed.get(lexemeId) ?? { ...old, cells: { ...old.cells } }
      row.cells[columnId] = { ...row.cells[columnId], ...delta }
      const letter = columnIndex.value.get(columnId)?.sourceColumnLetter
      const raw = state === 'normal' ? value : ''
      if (letter === 'CZ') row.definitionRaw = raw
      if (letter === 'K') row.representativeChar = { raw, display: raw }
      if (letter === 'A') row.compositePronunciation = { raw, display: raw }
      const level = { DI: 'level1', DJ: 'level2', DK: 'level3' }[letter ?? '']
      if (level) row.theme = { ...row.theme, [level]: raw }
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
    for (const change of changes) {
      if (change.version > (getCell(change)?.version ?? -1)) {
        patchCell(change, change.value, change.version, change.value === '' ? 'cleared' : undefined)
      }
    }
  }

  const { rowCache, cacheRow, hasWindow, waitWindow, resetWindow, cancelWindowRequest, currentWindowTarget, reloadWindow, loadWindow, loadViewport } = useFaanjyutWindow({
    orderedIds, rows, windowStart, loading, loadingWindow, error, preferences, drafts, pending, selected, currentCells,
    getRevision: () => rowRevision, getLeaseRevision: () => collaboration.getLeaseRevision(),
    applyLeaseSnapshot, patchCell, syncSelectionSnapshots,
  })

  async function syncRowCommentCount(lexemeId: string, columnId?: string) {
    if (!columnId || !preferences.value.matrixColumns.includes(columnId)) return
    const generation = queryGeneration
    await waitWindow()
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
      selectionRange.value = null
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
    selectionRange.value = null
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
      const dirty = session.value !== session.baseValue || session.restoreNull
      const state = data.state ?? (data.value ? undefined : session.baseState ?? 'null')
      patchCell(session, data.value, data.version, state)
      if (changed && dirty && data.value !== session.value) {
        conflicts.value = { ...session }
        persistEnrichedDraft({ ...session, error: '此格已有後續修改，請比較兩個版本。' })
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
      const owner = cause?.data?.data?.owner
      if (owner?.sessionId && owner?.expiresAt) updateLease({ lexemeId, columnId, ...owner }, 'acquire')
      const message = owner?.name ? owner.name + ' 正在編輯此格' : extractFaanJyutError(cause)
      if (editing.value === session) editing.value = null
      if (session.value !== session.baseValue) persistEnrichedDraft({ ...session, error: message })
      toast.add({ title: message, color: 'warning' })
      return false
    } finally {
      if (acquiring.value === key) acquiring.value = null
    }
  }

  async function begin(
    address: CellAddress,
    replacement?: string,
    restore = false,
    expected?: { version: number; value: string; restoreNull?: boolean },
  ) {
    const key = addressKey(address)
    const peer = locks.value[key]
    const col = columnIndex.value.get(address.columnId)
    if (!writeEnabled.value || !col?.canEdit || (peer && peer.sessionId !== sessionId.value)) {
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
    editing.value = {
      lexemeId, columnId, token: '', expiresAt: '', baseValue, baseVersion, value,
      baseState: current?.state ?? previous?.baseState ?? 'null',
      originalDraft: previous, updatedAt: Date.now(), restoreNull: expected?.restoreNull,
      mutationId: restore && !expected ? previous?.mutationId : undefined,
    }
    const session = editing.value
    if (value !== baseValue) persistEnrichedDraft(session)
    if (navigator.onLine) session.ready = acquire(session)
    else toast.add({ title: '離線編輯，文字會儲存在本機', color: 'warning' })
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
      persistEnrichedDraft({ ...session, error: '離線草稿，連線後可重試。' })
      return false
    }
    if (!(await session.ready)) return false
    if (session.value === session.baseValue && !session.restoreNull) {
      forgetDraft(session)
      await release(session)
      return true
    }
    const mutationId = session.mutationId ?? crypto.randomUUID()
    const draft = { ...session, mutationId }
    if (!drafts.value[key] || drafts.value[key]?.value === draft.value) {
      persistEnrichedDraft(draft)
    }
    patchCell(session, session.value)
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
            restoreNull: session.restoreNull,
          },
        },
      )
      const { value, version } = res.data
      const state = res.data.state ?? (value === '_' ? 'absent' : value ? 'normal' : 'cleared')
      patchCell(session, value, version, state)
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
          patchCell(session, session.baseValue, session.baseVersion, session.baseState)
        }
        toast.add({
          title: '文字已保留為草稿',
          description: extractFaanJyutError(cause),
          color: 'error',
        })
        await release(session)
      }
      if (details?.warnings?.length) {
        patchCell(session, session.baseValue, session.baseVersion, session.baseState)
      }
      return false
    }
  }

  async function finish(cancel = false) {
    const session = editing.value
    if (!session) return true
    editing.value = null
    if (cancel || (!session.restoreNull && session.value === session.baseValue)) {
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

  async function confirmWarnings(accept: boolean) {
    const dialog = warnings.value
    if (!dialog) return
    warnings.value = null
    if (accept) return saveSession(dialog.draft, dialog.messages)
    await release(dialog.draft)
    applyRemote(dialog.draft)
    await begin(dialog.draft, undefined, true)
  }

  const batch = useFaanjyutBatch({
    rows, orderedIds, columnIndex, drafts, pending, sessionId, writeEnabled, error,
    finish, awaitPendingSaves, applyRemote, patchCells,
  })

  async function retryDraft(draft: CellDraft) {
    if (!navigator.onLine || pending.value[addressKey(draft)] || editing.value) return false
    await begin(draft, undefined, true)
    return sameCell(editing.value, draft) && await finish()
  }

  async function retryAllDrafts() {
    let saved = 0
    const list = draftList.value
    for (const draft of list) {
      if (warnings.value || conflicts.value || !navigator.onLine) break
      if (await retryDraft(draft)) saved++
    }
    toast.add({ title: '已儲存 ' + saved + ' 條，待處理 ' + (list.length - saved) + ' 條',
      color: saved === list.length ? 'success' : 'warning' })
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
    const stats = { total: 0, normal: 0, absent: 0, cleared: 0, empty: 0, missing: 0 }
    const range = selectionRange.value
    if (!range) return { ...stats, total: selected.value ? 1 : 0 }
    const ids = orderedIds.value
    const cols = visibleColumns.value
    const r1 = ids.indexOf(range.anchor.lexemeId)
    const r2 = ids.indexOf(range.focus.lexemeId)
    const c1 = cols.findIndex(c => c.id === range.anchor.columnId)
    const c2 = cols.findIndex(c => c.id === range.focus.columnId)
    if (Math.min(r1, r2, c1, c2) < 0) return stats
    const selectedCols = cols.slice(Math.min(c1, c2), Math.max(c1, c2) + 1)
    stats.total = (Math.abs(r2 - r1) + 1) * selectedCols.length
    for (let r = Math.min(r1, r2); r <= Math.max(r1, r2); r++) {
      const row = rowIndex.value.get(ids[r]!)
      if (!row) {
        stats.missing += selectedCols.length
        continue
      }
      for (const col of selectedCols) {
        const cell = row.cells[col.id]
        if (cell?.state === 'absent') stats.absent++
        else if (cell?.state === 'cleared') stats.cleared++
        else if (cellValue(cell)) stats.normal++
        else stats.empty++
      }
    }
    return stats
  })

  async function select(address: CellAddress, extendRange = false) {
    ++editGeneration
    acquiring.value = null
    if (!sameCell(editing.value, address)) void finish()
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
    storageError,
    ...batch,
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
    retryDraft,
    retryAllDrafts,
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
