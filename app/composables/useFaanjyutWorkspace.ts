import type {
  CellAddress,
  CellDraft,
  WorkspaceCell,
  WorkspaceColumn,
  WorkspacePreferences,
  WorkspacePresence,
  WorkspaceRow,
} from '~/types/faanjyut-workspace'

type Envelope<T> = { success: boolean; data: T }
type EditSession = CellDraft & { token: string; expiresAt: string }
type CellLease = CellAddress & {
  userId: string
  sessionId: string
  name?: string
  expiresAt: string
}
type WindowData = { rows: WorkspaceRow[]; leases?: CellLease[] }
const addressKey = (address: CellAddress) =>
  `${address.lexemeId}:${address.columnId}`
const cellValue = (cell?: WorkspaceCell) =>
  cell?.state === 'absent' ? '_' : (cell?.raw ?? '')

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
  const connected = ref(false)
  const orderChanged = ref(false)
  const selected = ref<CellAddress | null>(null)
  const editing = ref<EditSession | null>(null)
  const acquiring = ref<string | null>(null)
  const drafts = ref<Record<string, CellDraft>>({})
  const pending = ref<Record<string, boolean>>({})
  const conflicts = ref<CellDraft | null>(null)
  const warnings = ref<{ draft: EditSession; messages: unknown[] } | null>(null)
  const people = shallowRef<WorkspacePresence[]>([])
  const locks = ref<Record<string, CellLease>>({})
  const preferences = ref<WorkspacePreferences>({
    matrixColumns: [],
    widths: {},
    presets: [],
    frozenColumnIds: [],
    currentPresetId: null,
  })
  const query = reactive({ q: '', scope: 'all', cellFilter: '', match: 'any' })
  const sessionId = ref('')
  const undoStack: Array<{
    address: CellAddress
    value: string
    version: number
  }> = []
  const saving = new Map<string, Promise<boolean>>()
  const windowRequests = new Map<
    string,
    { promise: Promise<Envelope<WindowData>>; leaseRevision: number }
  >()
  const leaseEvents = new Map<string, number>()
  let leaseRevision = 0
  const remoteChanges = new Map<string, { value: string; version: number }>()
  const currentCells = new Map<string, WorkspaceCell>()
  let opening: {
    address: CellAddress
    generation: number
    replacement?: string
  } | null = null
  let events: EventSource | null = null
  let heartbeat: ReturnType<typeof setInterval> | undefined
  let presenceTimer: ReturnType<typeof setTimeout> | undefined
  let preferenceTimer: ReturnType<typeof setTimeout> | undefined
  let leaseExpiryTimer: ReturnType<typeof setTimeout> | undefined
  let queryGeneration = 0
  let windowGeneration = 0
  let editGeneration = 0
  let lifecycleGeneration = 0
  let active = false
  let preferencesLoaded = false
  const draftStorageKey = () => `faanjyut:drafts:${user.value?.id}`
  const sameCell = (a: CellAddress | null, b: CellAddress | null) =>
    !!a && !!b && addressKey(a) === addressKey(b)
  const visibleColumns = computed(() =>
    preferences.value.matrixColumns
      .map((id) => columns.value.find((c) => c.id === id))
      .filter((c): c is WorkspaceColumn => !!c),
  )
  const onlineCount = computed(
    () => new Set(people.value.map((p) => p.userId)).size,
  )
  const draftList = computed(() =>
    Object.values(drafts.value).sort((a, b) => b.updatedAt - a.updatedAt),
  )
  const getCell = (address: CellAddress) =>
    rows.value.find((row) => row.id === address.lexemeId)?.cells[
      address.columnId
    ] ?? currentCells.get(addressKey(address))

  function report(cause: unknown, fallback = '操作失敗') {
    const e = cause as {
      data?: { message?: string; statusMessage?: string }
      message?: string
    }
    return e?.data?.message || e?.data?.statusMessage || e?.message || fallback
  }

  function persistDraft(draft: CellDraft) {
    const {
      lexemeId,
      columnId,
      value,
      baseValue,
      baseVersion,
      updatedAt,
      error: draftError,
      mutationId,
    } = draft
    drafts.value[addressKey(draft)] = {
      lexemeId,
      columnId,
      value,
      baseValue,
      baseVersion,
      updatedAt,
      ...(draftError ? { error: draftError } : {}),
      ...(mutationId ? { mutationId } : {}),
    }
    try {
      localStorage.setItem(draftStorageKey(), JSON.stringify(drafts.value))
    } catch {
      error.value = '瀏覽器未能保存草稿，請先複製文字。'
    }
  }

  function forgetDraft(address: CellAddress) {
    delete drafts.value[addressKey(address)]
    try {
      localStorage.setItem(draftStorageKey(), JSON.stringify(drafts.value))
    } catch {
      error.value = '瀏覽器未能更新草稿記錄。'
    }
  }

  function patchCell(address: CellAddress, value: string, version?: number) {
    if (version !== undefined)
      currentCells.set(addressKey(address), {
        ...currentCells.get(addressKey(address)),
        raw: value,
        state: value === '_' ? 'absent' : value ? 'normal' : 'null',
        version,
      })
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
                state: value === '_' ? 'absent' : value ? 'normal' : 'null',
                ...(version === undefined ? {} : { version }),
              },
            },
          },
    )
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

  function applyRemote(address: CellAddress) {
    const key = addressKey(address)
    const remote = remoteChanges.get(key)
    if (!remote) return
    remoteChanges.delete(key)
    if (remote.version > (getCell(address)?.version ?? -1))
      patchCell(address, remote.value, remote.version)
  }

  function scheduleLeaseExpiry() {
    clearTimeout(leaseExpiryTimer)
    const now = Date.now()
    for (const [key, lease] of Object.entries(locks.value))
      if (
        !Number.isFinite(Date.parse(lease.expiresAt)) ||
        Date.parse(lease.expiresAt) <= now
      )
        delete locks.value[key]
    const expiries = Object.values(locks.value)
      .map((lease) => Date.parse(lease.expiresAt))
      .filter(Number.isFinite)
    if (expiries.length)
      leaseExpiryTimer = setTimeout(
        scheduleLeaseExpiry,
        Math.max(1, Math.min(...expiries) - now),
      )
  }

  function updateLease(lease: CellLease, action: string) {
    const key = addressKey(lease)
    leaseEvents.set(key, ++leaseRevision)
    if (action === 'release') {
      if (
        locks.value[key]?.sessionId === lease.sessionId &&
        locks.value[key]?.userId === lease.userId
      )
        delete locks.value[key]
    } else if (Date.parse(lease.expiresAt) > Date.now())
      locks.value[key] = lease
    scheduleLeaseExpiry()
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
    patchCell(address, cellValue(cell), cell?.version ?? 0)
  }

  async function loadWindow(index: number, force = false) {
    const generation = ++windowGeneration
    const queryToken = queryGeneration
    const total = orderedIds.value.length
    if (!total) {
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
      loadingWindow.value = false
      return
    }
    start = Math.max(0, Math.min(Math.max(0, total - 120), start))
    if (
      (target - start < 30 && start > 0) ||
      (target - start >= 90 && start + 120 < total)
    )
      start = Math.max(0, Math.min(Math.max(0, total - 120), target - 60))
    if (!force && start === windowStart.value && rows.value.length) {
      loadingWindow.value = false
      return
    }
    const ids = orderedIds.value.slice(start, start + 120)
    if (editing.value && !ids.includes(editing.value.lexemeId)) await finish()
    if (generation !== windowGeneration || queryToken !== queryGeneration)
      return
    loadingWindow.value = true
    try {
      const columnIds = [...preferences.value.matrixColumns]
      const requestKey = JSON.stringify([queryToken, ids, columnIds])
      let request = windowRequests.get(requestKey)
      if (!request) {
        request = {
          promise: $fetch<Envelope<WindowData>>('/api/faanjyut/window', {
            method: 'POST',
            body: { ids, columnIds },
          }),
          leaseRevision,
        }
        windowRequests.set(requestKey, request)
        const entry = request
        void request.promise
          .finally(() => {
            if (windowRequests.get(requestKey) === entry)
              windowRequests.delete(requestKey)
          })
          .catch(() => {})
      }
      const res = await request.promise
      if (generation !== windowGeneration || queryToken !== queryGeneration)
        return
      if (res.data.leases) {
        const incoming = new Map(
          res.data.leases.map((lease) => [addressKey(lease), lease]),
        )
        for (const id of ids)
          for (const columnId of columnIds) {
            const key = addressKey({ lexemeId: id, columnId })
            if ((leaseEvents.get(key) ?? 0) > request.leaseRevision) continue
            const lease = incoming.get(key)
            if (lease) locks.value[key] = lease
            else delete locks.value[key]
          }
        scheduleLeaseExpiry()
      }
      rows.value = res.data.rows
      windowStart.value = start
      for (const row of rows.value)
        for (const [columnId, cell] of Object.entries(row.cells)) {
          const cached = currentCells.get(
            addressKey({ lexemeId: row.id, columnId }),
          )
          if (cached && (cached.version ?? 0) > (cell.version ?? 0))
            patchCell(
              { lexemeId: row.id, columnId },
              cellValue(cached),
              cached.version,
            )
        }
      for (const draft of Object.values(drafts.value))
        if (pending.value[addressKey(draft)]) patchCell(draft, draft.value)
    } catch (cause) {
      if (generation === windowGeneration && queryToken === queryGeneration)
        error.value = report(cause, '載入行失敗')
    } finally {
      if (generation === windowGeneration) loadingWindow.value = false
    }
  }

  async function refresh(anchorId?: string) {
    preserveOpening()
    opening = null
    ++editGeneration
    acquiring.value = null
    const generation = ++queryGeneration
    ++windowGeneration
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
      orderChanged.value = false
      await loadWindow(
        Math.max(0, anchorId ? orderedIds.value.indexOf(anchorId) : 0),
        true,
      )
    } catch (cause) {
      error.value = report(cause)
    } finally {
      if (generation === queryGeneration) loading.value = false
    }
  }

  async function savePreferences() {
    try {
      await $fetch('/api/faanjyut/preferences', {
        method: 'PUT',
        body: preferences.value,
      })
    } catch (cause) {
      toast.add({
        title: '偏好設定未保存',
        description: report(cause),
        color: 'error',
      })
    }
  }

  function queuePreferences() {
    clearTimeout(preferenceTimer)
    preferenceTimer = setTimeout(savePreferences, 350)
  }

  async function changeColumns(ids: string[]) {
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
    preferences.value.frozenColumnIds =
      preferences.value.frozenColumnIds.filter((id) => ids.includes(id))
    if (selected.value && !ids.includes(selected.value.columnId))
      selected.value = ids[0] ? { ...selected.value, columnId: ids[0] } : null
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
    publishSelection()
    if (
      !writeEnabled.value ||
      !columns.value.find((c) => c.id === address.columnId)?.canEdit
    )
      return
    if (sameCell(editing.value, address)) {
      if (replacement !== undefined)
        updateValue(editing.value!.value + replacement)
      return
    }
    if (opening && sameCell(opening.address, address)) {
      if (replacement !== undefined)
        opening.replacement = (opening.replacement ?? '') + replacement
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
      if (generation !== editGeneration || !active) {
        await release(session)
        return
      }
      patchCell(address, baseValue, baseVersion)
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
          conflicts.value = restored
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
        if (owner?.userId && owner?.sessionId && owner?.expiresAt)
          updateLease({ ...address, ...owner }, 'acquire')
        toast.add({
          title: '未能進入編輯',
          description: owner?.name
            ? `${owner.name} 正在編輯此格`
            : report(cause),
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
    if (!drafts.value[key] || drafts.value[key]?.value === draft.value)
      persistDraft(draft)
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
      patchCell(session, res.data.value, res.data.version)
      if (drafts.value[key]?.mutationId === mutationId) forgetDraft(session)
      if (
        recordUndo &&
        session.value !== session.baseValue &&
        res.data.version !== session.baseVersion
      )
        undoStack.push({
          address: { lexemeId: session.lexemeId, columnId: session.columnId },
          value: session.baseValue,
          version: res.data.version,
        })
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
        persistDraft({ ...retained, error: report(cause) })
        if (
          cause?.statusCode === 409 ||
          cause?.status === 409 ||
          cause?.data?.statusCode === 409 ||
          cause?.response?.status === 409
        ) {
          try {
            await loadCurrent(session)
            conflicts.value = retained
          } catch {
            error.value = '未能載入目前值，草稿已保留。'
          }
        } else patchCell(session, session.baseValue, session.baseVersion)
        toast.add({
          title: '文字已保留為草稿',
          description: report(cause),
          color: 'error',
        })
        await release(session)
      }
      if (details?.warnings?.length)
        patchCell(session, session.baseValue, session.baseVersion)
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
    if (accept) await saveSession(dialog.draft, true)
    else {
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
    publishSelection()
  }

  async function navigateCell(dx: number, dy: number, enterEdit = false) {
    const ids = orderedIds.value
    const cols = visibleColumns.value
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

  async function publishPresence() {
    if (!active) return
    const generation = lifecycleGeneration
    try {
      const result = await $fetch<Envelope<{ users?: WorkspacePresence[] }>>(
        '/api/faanjyut/presence',
        {
          method: 'POST',
          body: {
            sessionId: sessionId.value,
            selected: selected.value,
            editing: editing.value
              ? {
                  lexemeId: editing.value.lexemeId,
                  columnId: editing.value.columnId,
                }
              : null,
          },
        },
      )
      if (!active) {
        await $fetch('/api/faanjyut/presence', {
          method: 'POST',
          body: { action: 'leave', sessionId: sessionId.value },
        }).catch(() => {})
        return
      }
      if (generation !== lifecycleGeneration) return
      if (result.data?.users) people.value = result.data.users
    } catch {
      if (active && generation === lifecycleGeneration) connected.value = false
    }
  }

  function publishSelection() {
    clearTimeout(presenceTimer)
    presenceTimer = setTimeout(publishPresence, 100)
  }

  async function tick() {
    await publishPresence()
    const session = editing.value ?? warnings.value?.draft
    if (!session) return
    try {
      const res = await $fetch<Envelope<{ expiresAt: string }>>(
        '/api/faanjyut/lease',
        {
          method: 'POST',
          body: { ...session, action: 'renew', sessionId: sessionId.value },
        },
      )
      session.expiresAt = res.data.expiresAt
    } catch {
      if (
        editing.value?.token !== session.token &&
        warnings.value?.draft.token !== session.token
      )
        return
      persistDraft({ ...session, error: '編輯權已失效，請重新開啟草稿。' })
      if (editing.value?.token === session.token) editing.value = null
      if (warnings.value?.draft.token === session.token) warnings.value = null
      error.value = '連線中斷或編輯權已失效，文字已保留為草稿。'
    }
  }

  async function activate() {
    if (active) return
    active = true
    const generation = ++lifecycleGeneration
    sessionId.value ||= crypto.randomUUID()
    try {
      drafts.value = JSON.parse(localStorage.getItem(draftStorageKey()) ?? '{}')
    } catch {
      drafts.value = {}
    }
    await publishPresence()
    if (!active || generation !== lifecycleGeneration) return
    events = new EventSource(
      `/api/faanjyut/events?sessionId=${encodeURIComponent(sessionId.value)}`,
    )
    events.onopen = () => {
      if (active && generation === lifecycleGeneration) {
        connected.value = true
        void loadWindow(windowStart.value + 60, true)
        void publishPresence()
      }
    }
    events.onerror = () => {
      if (active && generation === lifecycleGeneration) connected.value = false
    }
    events.onmessage = (event) => {
      if (!active || generation !== lifecycleGeneration) return
      let message: any
      try {
        message = JSON.parse(event.data)
      } catch {
        return
      }
      const payload = message.payload
      if (message.type === 'presence') people.value = payload.users ?? []
      else if (
        message.type === 'lease.changed' &&
        payload &&
        typeof payload.lexemeId === 'string' &&
        typeof payload.columnId === 'string' &&
        typeof payload.userId === 'string' &&
        typeof payload.sessionId === 'string' &&
        (payload.action === 'release' || typeof payload.expiresAt === 'string')
      )
        updateLease(
          { ...payload, expiresAt: payload.expiresAt ?? '' },
          payload.action,
        )
      else if (
        message.type === 'cell.changed' &&
        payload &&
        typeof payload.lexemeId === 'string' &&
        typeof payload.columnId === 'string' &&
        typeof payload.value === 'string' &&
        typeof payload.version === 'number'
      ) {
        const key = addressKey(payload)
        if (
          pending.value[key] ||
          sameCell(editing.value, payload) ||
          sameCell(warnings.value?.draft ?? null, payload)
        ) {
          if (payload.version > (remoteChanges.get(key)?.version ?? -1))
            remoteChanges.set(key, {
              value: payload.value,
              version: payload.version,
            })
        } else if (payload.version > (getCell(payload)?.version ?? -1))
          patchCell(payload, payload.value, payload.version)
      } else if (
        message.type === 'order.changed' ||
        message.type === 'rows.changed'
      )
        orderChanged.value = true
      else if (message.type === 'columns.changed')
        void refresh(selected.value?.lexemeId)
      else if (message.type === 'reconnect') {
        void loadWindow(windowStart.value + 60, true)
        void publishPresence()
      }
    }
    heartbeat = setInterval(tick, 10000)
  }

  async function deactivate() {
    if (!active) return
    ++lifecycleGeneration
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
    void finish()
    active = false
    connected.value = false
    events?.close()
    events = null
    clearInterval(heartbeat)
    clearTimeout(leaseExpiryTimer)
    locks.value = {}
    leaseEvents.clear()
    clearTimeout(presenceTimer)
    if (preferenceTimer) {
      clearTimeout(preferenceTimer)
      void savePreferences()
    }
    await $fetch('/api/faanjyut/presence', {
      method: 'POST',
      body: { action: 'leave', sessionId: sessionId.value },
    }).catch(() => {})
  }

  onBeforeUnmount(deactivate)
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
    sameCell,
    addressKey,
    cellValue,
    getCell,
    refresh,
    loadWindow,
    changeColumns,
    queuePreferences,
    savePreferences,
    begin,
    select,
    finish,
    updateValue,
    navigateCell,
    undo,
    confirmWarnings,
    forgetDraft,
    activate,
    deactivate,
  }
}
