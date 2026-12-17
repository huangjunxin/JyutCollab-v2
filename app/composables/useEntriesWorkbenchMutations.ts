import type { ComputedRef, Ref } from 'vue'
import type { Entry, PendingRevisionSummary } from '~/types'
import { deepCopy } from '~/composables/useEntryBaseline'
import { getEntryIdString, getEntryKey } from '~/utils/entryKey'

export interface ConfirmDialogOptions {
  title: string
  message: string
  confirmText?: string
  danger?: boolean
}

export interface UseEntriesWorkbenchMutationsOptions {
  canDeleteEntry: (entry: Entry) => boolean
  user: Ref<{ id?: string; role?: string } | null | undefined>
  entries: Ref<Entry[]>
  allLoadedPageEntries: ComputedRef<Entry[]>
  viewMode: Ref<'flat' | 'aggregated' | 'lexeme'>
  pagination: { page: number; perPage: number; total: number; totalPages: number }
  expandedGroupKeys: Ref<Set<string>>
  isAllFetched: Ref<boolean>
  isMobile: Ref<boolean>
  editingCell: Ref<{ entryId: string; field: string } | null>
  aiSuggestion: Ref<string | null>
  aiSuggestionId: Ref<string | null>
  aiSuggestionForField: Ref<string | null>
  fetchEntries: () => Promise<void>
  fetchAllEntries: () => Promise<void>
  invalidateCache: () => void
  getUserDefaultDialect: () => string
  autoExpandGroupForEntry: (entry: Entry) => void
  flushActiveCellEdit: () => void
  cancelCellEdit: () => void
  focusNewRowHeadword: (entry: Entry) => void
  migrateSavedEntryTransientState: (prevId: string, nextId: string) => void
  setBaselineForEntry: (entry: Entry) => void
  restoreEntryFromBaseline: (entry: Entry) => boolean
  applyDraftOntoEntry: (target: Entry, draft: any) => void
  removeEntryFromLocalStorage: (id: string) => void
  persistDirtyDrafts: () => void
  markModifiedAISuggestionsForEntry: (entry: Entry) => Promise<void>
  clearAcceptedAITrackersForEntry: (entry: Entry) => void
  markUninteractedSuggestionsIgnored: (entry: Entry) => void
  enqueueIgnoredAISuggestion: (
    suggestionId: string | undefined | null,
    entryKey: string,
    entryId: string | undefined,
    field: string,
    reason: string
  ) => void
  flushPendingIgnored: () => Promise<void>
  onEntryIdMigrated?: (prevId: string, nextId: string) => void
  onEntryDeleted?: (entry: Entry) => void
}

function createLocalEntryId(prefix: 'new' | 'dup'): string {
  if (typeof crypto?.randomUUID === 'function') return `${prefix}-${crypto.randomUUID()}`
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`
}

export function useEntriesWorkbenchMutations(options: UseEntriesWorkbenchMutationsOptions) {
  const {
    user,
    entries,
    allLoadedPageEntries,
    viewMode,
    pagination,
    expandedGroupKeys,
    isAllFetched,
    isMobile,
    editingCell,
    aiSuggestion,
    aiSuggestionId,
    aiSuggestionForField,
    fetchEntries,
    fetchAllEntries,
    invalidateCache,
    getUserDefaultDialect,
    autoExpandGroupForEntry,
    flushActiveCellEdit,
    cancelCellEdit,
    focusNewRowHeadword,
    migrateSavedEntryTransientState,
    setBaselineForEntry,
    restoreEntryFromBaseline,
    applyDraftOntoEntry,
    removeEntryFromLocalStorage,
    persistDirtyDrafts,
    markModifiedAISuggestionsForEntry,
    clearAcceptedAITrackersForEntry,
    markUninteractedSuggestionsIgnored,
    enqueueIgnoredAISuggestion,
    flushPendingIgnored,
    onEntryIdMigrated,
    onEntryDeleted
  } = options

  const toast = useToast()

  const savingAll = ref(false)
  const savingEntryKeys = ref<Set<string>>(new Set())
  const isAnyEntrySaving = computed(() => savingEntryKeys.value.size > 0)

  // Non-blocking confirmation modal state (replaces window.confirm)
  const confirmDialogOpen = ref(false)
  const confirmDialogTitle = ref('')
  const confirmDialogMessage = ref('')
  const confirmDialogConfirmText = ref('確認')
  const confirmDialogDanger = ref(false)
  let confirmResolver: ((accepted: boolean) => void) | null = null

  function requestConfirm(opts: ConfirmDialogOptions): Promise<boolean> {
    if (confirmResolver) {
      confirmResolver(false)
      confirmResolver = null
    }
    confirmDialogTitle.value = opts.title
    confirmDialogMessage.value = opts.message
    confirmDialogConfirmText.value = opts.confirmText ?? '確認'
    confirmDialogDanger.value = opts.danger ?? false
    confirmDialogOpen.value = true
    return new Promise<boolean>((resolve) => {
      confirmResolver = resolve
    })
  }

  function resolveConfirm(accepted: boolean) {
    confirmDialogOpen.value = false
    const resolver = confirmResolver
    confirmResolver = null
    resolver?.(accepted)
  }

  // External etymons & lexeme merge modals
  const externalEtymonModalOpen = ref(false)
  const activeExternalEtymonLexemeId = ref<string | null>(null)
  const activeExternalEtymonLexemeLabel = ref<string>('')

  const lexemeMergeModalOpen = ref(false)
  const lexemeMerging = ref(false)
  const mergeSourceLexemeId = ref<string | null>(null)
  const mergeSourceLabel = ref<string>('')
  const mergeIsGroupMerge = ref(false)
  const mergeTargetEntryIds = ref<string[]>([])

  // Mobile batch delete state
  const mobileBatchDeleteSheetOpen = ref(false)
  const mobileBatchDeletePendingIds = ref<string[]>([])
  const mobileResetSelectionTrigger = ref(0)

  async function reloadAfterWrite() {
    invalidateCache()
    if (isAllFetched.value) {
      await fetchAllEntries()
    } else {
      await fetchEntries()
    }
  }

  function getEntrySavingKey(entry: Entry): string {
    return String((entry as any)._tempId || entry.id || getEntryKey(entry) || '')
  }

  function isEntrySaving(entry: Entry): boolean {
    const key = getEntrySavingKey(entry)
    return !!key && savingEntryKeys.value.has(key)
  }

  function setEntrySaving(entry: Entry, value: boolean) {
    const key = getEntrySavingKey(entry)
    if (!key) return
    const next = new Set(savingEntryKeys.value)
    if (value) next.add(key)
    else next.delete(key)
    savingEntryKeys.value = next
  }

  function getStatusForSave(entry: Entry): Entry['status'] {
    const role = user.value?.role
    const status = entry.status || 'draft'
    if (role === 'reviewer' || role === 'admin') {
      return status
    }
    if (status === 'draft' || status === 'rejected') return 'pending_review'
    return status
  }

  function buildPutBody(entry: Entry, statusToSave: Entry['status']): Record<string, unknown> {
    const putBody: Record<string, unknown> = {
      baseVersion: entry.version ?? 0,
      headword: entry.headword,
      dialect: entry.dialect,
      phonetic: entry.phonetic,
      entryType: entry.entryType,
      senses: entry.senses,
      theme: entry.theme,
      meta: entry.meta,
      status: statusToSave
    }
    const lexemeId = (entry as any).lexemeId
    if (lexemeId !== undefined && lexemeId !== null && !String(lexemeId).startsWith('__unassigned__:')) {
      putBody.lexemeId = lexemeId
    }
    if (entry.morphemeRefs !== undefined) {
      putBody.morphemeRefs = entry.morphemeRefs || []
    }
    return putBody
  }

  function addNewRow() {
    const defaultDialect = getUserDefaultDialect()
    const tempId = createLocalEntryId('new')
    const newEntry: any = {
      _tempId: tempId,
      id: tempId,
      headword: { display: '', normalized: '', isPlaceholder: false },
      text: '',
      dialect: { name: defaultDialect },
      phonetic: { jyutping: [] },
      entryType: 'word',
      senses: [{ definition: '', examples: [] }],
      theme: {},
      meta: {},
      status: 'draft',
      _isNew: true,
      _isDirty: false
    }
    entries.value.unshift(newEntry)
    autoExpandGroupForEntry(newEntry)
    persistDirtyDrafts()

    if (isMobile.value) return
    nextTick(() => focusNewRowHeadword(newEntry))
  }

  function duplicateEntry(entry: Entry) {
    const defaultDialect = getUserDefaultDialect()
    const tempId = createLocalEntryId('dup')
    const clonedHeadword = entry.headword
      ? deepCopy(entry.headword)
      : { display: '', normalized: '', isPlaceholder: false }
    const clonedPhonetic = entry.phonetic ? deepCopy(entry.phonetic) : { jyutping: [] }
    const clonedSenses = entry.senses?.length
      ? deepCopy(entry.senses)
      : [{ definition: '', examples: [] }]
    const clonedTheme = entry.theme ? deepCopy(entry.theme) : {}
    const clonedMeta = entry.meta ? deepCopy(entry.meta) : {}
    const clonedRefs = entry.refs?.length ? deepCopy(entry.refs) : undefined
    const clonedMorphemeRefs = entry.morphemeRefs?.length ? deepCopy(entry.morphemeRefs) : undefined

    const newEntry: any = {
      _tempId: tempId,
      id: tempId,
      headword: clonedHeadword,
      text: entry.text ?? clonedHeadword.display,
      dialect: { name: defaultDialect },
      phonetic: clonedPhonetic,
      entryType: entry.entryType ?? 'word',
      senses: clonedSenses,
      refs: clonedRefs,
      theme: clonedTheme,
      meta: clonedMeta,
      lexemeId: (entry as any).lexemeId,
      morphemeRefs: clonedMorphemeRefs,
      status: 'draft',
      _isNew: true,
      _isDirty: false
    }
    entries.value.unshift(newEntry)
    autoExpandGroupForEntry(newEntry)
    persistDirtyDrafts()

    if (isMobile.value) return
    nextTick(() => focusNewRowHeadword(newEntry))
  }

  async function saveNewEntryInternal(entry: Entry, opts?: { skipReload?: boolean; silent?: boolean }): Promise<boolean> {
    if (!entry.headword?.display?.trim() && !entry.text?.trim()) {
      if (!opts?.silent) {
        toast.add({ title: '請輸入詞條文本', color: 'warning' })
      }
      return false
    }

    if (isEntrySaving(entry)) return false
    setEntrySaving(entry, true)
    try {
      markUninteractedSuggestionsIgnored(entry)
      await flushPendingIgnored()

      const role = user.value?.role
      const statusForNew = (role === 'reviewer' || role === 'admin') ? 'approved' : 'pending_review'

      const body: Record<string, unknown> = {
        headword: entry.headword,
        text: entry.text,
        dialect: entry.dialect,
        phonetic: entry.phonetic,
        entryType: entry.entryType,
        senses: entry.senses,
        theme: entry.theme,
        meta: entry.meta,
        status: statusForNew,
        clientEntryKey: getEntryIdString(entry)
      }
      const lexemeId = (entry as any).lexemeId
      if (lexemeId && !String(lexemeId).startsWith('__unassigned__:')) {
        body.lexemeId = lexemeId
      }
      if (entry.morphemeRefs && entry.morphemeRefs.length > 0) {
        body.morphemeRefs = entry.morphemeRefs
      }
      const response = await $fetch<{ success: boolean; data?: any }>('/api/entries', {
        method: 'POST',
        body
      })

      if (!response.success || !response.data) return false

      const index = entries.value.findIndex(e => e.id === entry.id || (e as any)._tempId === (entry as any)._tempId)
      const prevTempId = String((entry as any)._tempId || entry.id || '')
      const saved = {
        ...response.data,
        createdBy: response.data.createdBy ?? (entry as any).createdBy,
        _isNew: false,
        _isDirty: false
      } as unknown as Entry
      const savedId = String(saved.id || '')

      if (prevTempId && savedId) {
        migrateSavedEntryTransientState(prevTempId, savedId)
        onEntryIdMigrated?.(prevTempId, savedId)
      }
      if (index !== -1) {
        entries.value[index] = saved
      }
      removeEntryFromLocalStorage(prevTempId)
      setBaselineForEntry(saved)
      await markModifiedAISuggestionsForEntry(saved)
      clearAcceptedAITrackersForEntry(saved)

      pagination.total++
      invalidateCache()

      if (!opts?.skipReload && (viewMode.value === 'aggregated' || viewMode.value === 'lexeme')) {
        const savedData = response.data
        const postSaveGroupKey = viewMode.value === 'lexeme'
          ? (savedData?.lexemeId || savedData?.headword?.normalized || savedData?.headword?.display || '')
          : (savedData?.headword?.normalized || savedData?.headword?.display || savedData?.text || '')
        await reloadAfterWrite()
        if (postSaveGroupKey) {
          const next = new Set(expandedGroupKeys.value)
          next.add(postSaveGroupKey)
          expandedGroupKeys.value = next
        }
      }
      return true
    } catch (error: any) {
      console.error('Failed to save entry:', error)
      if (!opts?.silent) {
        const msg = error?.data?.message || error?.data?.statusMessage || error?.statusMessage || error?.message
        toast.add({ title: msg || '保存失敗', color: 'error' })
      }
      return false
    } finally {
      setEntrySaving(entry, false)
    }
  }

  async function saveNewEntry(entry: Entry) {
    flushActiveCellEdit()
    await saveNewEntryInternal(entry)
  }

  async function saveEntryChangesInternal(entry: Entry, opts?: { silent?: boolean }): Promise<boolean> {
    if (isEntrySaving(entry)) return false
    setEntrySaving(entry, true)
    const prevStatus = entry.status
    const statusToSave = getStatusForSave(entry)
    try {
      await markModifiedAISuggestionsForEntry(entry)
      markUninteractedSuggestionsIgnored(entry)
      await flushPendingIgnored()

      const putBody = buildPutBody(entry, statusToSave)
      if (entry._revisionEditing) {
        const { data } = await $fetch<{ data: PendingRevisionSummary }>('/api/entries/' + entry.id + '/revision', {
          method: 'PUT',
          body: { ...putBody, expectedUpdatedAt: entry.pendingRevision?.updatedAt }
        })
        entry.pendingRevision = data
        entry._revisionEditing = false
        restoreEntryFromBaseline(entry)
        removeEntryFromLocalStorage(entry.id || '')
        clearAcceptedAITrackersForEntry(entry)
        invalidateCache()
        if (!opts?.silent) toast.add({ title: '修訂已提交審核', color: 'success' })
        return true
      }
      const response = await $fetch<{ success: boolean; data?: { status?: string; version?: number } }>(`/api/entries/${entry.id}`, {
        method: 'PUT',
        body: putBody
      })

      if (!response.success) {
        entry.status = prevStatus
        return false
      }

      entry._isDirty = false
      entry.version = response.data?.version ?? (entry.version ?? 0) + 1
      entry.status = (response.data?.status as Entry['status']) || statusToSave
      removeEntryFromLocalStorage(entry.id || '')
      setBaselineForEntry(entry)
      clearAcceptedAITrackersForEntry(entry)
      invalidateCache()
      return true
    } catch (error: any) {
      entry.status = prevStatus
      console.error('Failed to save entry changes:', error)
      if (!opts?.silent) {
        toast.add({ title: error?.data?.message || '保存失敗', color: 'error' })
      }
      return false
    } finally {
      setEntrySaving(entry, false)
    }
  }

  async function saveEntryChanges(entry: Entry) {
    flushActiveCellEdit()
    await saveEntryChangesInternal(entry)
  }

  async function saveAllChanges() {
    if (savingAll.value || isAnyEntrySaving.value) return
    flushActiveCellEdit()

    const newEntries = allLoadedPageEntries.value.filter(e => (e as any)._isNew)
    const dirtyEntries = allLoadedPageEntries.value.filter(e => e._isDirty && !(e as any)._isNew)
    if (newEntries.length === 0 && dirtyEntries.length === 0) return

    const skippedEmptyNew = newEntries.filter(e => !e.headword?.display?.trim() && !e.text?.trim())
    const validNewEntries = newEntries.filter(e => Boolean(e.headword?.display?.trim() || e.text?.trim()))

    savingAll.value = true
    let savedCount = 0
    let failedCount = 0
    let createdAny = false

    try {
      const results = await Promise.allSettled([
        ...validNewEntries.map(async (entry) => {
          const ok = await saveNewEntryInternal(entry, { skipReload: true, silent: true })
          if (ok) createdAny = true
          return ok
        }),
        ...dirtyEntries.map(entry => saveEntryChangesInternal(entry, { silent: true }))
      ])

      for (const r of results) {
        if (r.status === 'fulfilled' && r.value) savedCount++
        else failedCount++
      }

      if (savedCount > 0) {
        invalidateCache()
        if (createdAny && (viewMode.value === 'aggregated' || viewMode.value === 'lexeme')) {
          await reloadAfterWrite()
        }
      }

      if (failedCount > 0 || skippedEmptyNew.length > 0) {
        const parts: string[] = []
        if (savedCount > 0) parts.push(`已保存 ${savedCount} 條`)
        if (failedCount > 0) parts.push(`${failedCount} 條保存失敗`)
        if (skippedEmptyNew.length > 0) parts.push(`${skippedEmptyNew.length} 條新建詞條缺少詞頭未保存`)
        toast.add({ title: parts.join('，'), color: failedCount > 0 ? 'error' : 'warning' })
      } else if (savedCount > 0) {
        toast.add({ title: `已保存全部 ${savedCount} 條更改`, color: 'success' })
      }
    } finally {
      savingAll.value = false
    }
  }

  async function cancelEdit(entry: Entry) {
    if (editingCell.value && String(editingCell.value.entryId) === getEntryIdString(entry)) {
      cancelCellEdit()
    }

    if ((entry as any)._isNew) {
      markUninteractedSuggestionsIgnored(entry)
      if (aiSuggestion.value && aiSuggestionId.value) {
        enqueueIgnoredAISuggestion(aiSuggestionId.value, getEntryIdString(entry), entry.id || (entry as any)._tempId, 'senses.0.definition', 'entry_cancelled')
        aiSuggestion.value = null
        aiSuggestionId.value = null
        aiSuggestionForField.value = null
      }
      void flushPendingIgnored()
      const index = entries.value.findIndex(e => e.id === entry.id || (e as any)._tempId === entry.id)
      if (index !== -1) {
        entries.value.splice(index, 1)
        removeEntryFromLocalStorage((entry as any)._tempId || entry.id || '')
      }
    } else {
      entry._revisionEditing = false
      const restored = restoreEntryFromBaseline(entry)
      if (!restored) {
        try {
          const resp = await $fetch<{ success: boolean; data?: any }>(`/api/entries/${entry.id}`)
          if (resp?.success && resp.data) {
            applyDraftOntoEntry(entry, { ...resp.data, _isNew: false, _isDirty: false } as any)
          }
          entry._isDirty = false
          setBaselineForEntry(entry)
        } catch (e) {
          console.error('Failed to restore entry from server:', e)
          entry._isDirty = false
        }
      }
      removeEntryFromLocalStorage(entry.id || '')
    }
  }

  async function withdrawRevision(entry: Entry) {
    if (!entry.pendingRevision) return
    if (!await requestConfirm({ title: '撤回修訂', message: `確定撤回詞條「${entry.headword?.display || entry.text || ''}」的待審修訂嗎？`, confirmText: '撤回修訂' })) return
    try {
      await $fetch(`/api/entries/${entry.id}/revision`, { method: 'DELETE' })
      entry.pendingRevision = null
      entry._revisionEditing = false
      entry._isDirty = false
      removeEntryFromLocalStorage(entry.id || '')
      await reloadAfterWrite()
      toast.add({ title: '已撤回修訂', color: 'success' })
    } catch (error: any) {
      toast.add({ title: error?.data?.message || '撤回修訂失敗', color: 'error' })
    }
  }

  async function deleteEntry(entry: Entry) {
    if (!options.canDeleteEntry(entry)) return
    const confirmed = await requestConfirm({
      title: '確認刪除詞條',
      message: `確定要刪除詞條「${entry.headword?.display || entry.text || ''}」嗎？此操作不可撤銷。`,
      confirmText: '確認刪除',
      danger: true
    })
    if (!confirmed) return

    try {
      await $fetch<unknown>(`/api/entries/${entry.id}`, { method: 'DELETE' })
      removeEntryFromLocalStorage(entry.id || '')
      invalidateCache()

      if (viewMode.value === 'aggregated' || viewMode.value === 'lexeme' || isAllFetched.value) {
        await reloadAfterWrite()
      } else {
        const index = entries.value.findIndex(e => e.id === entry.id)
        if (index !== -1) {
          entries.value.splice(index, 1)
          pagination.total = Math.max(0, pagination.total - 1)
        }
      }
      onEntryDeleted?.(entry)
    } catch (error: any) {
      console.error('Failed to delete entry:', error)
      toast.add({ title: error?.data?.message || '刪除失敗', color: 'error' })
    }
  }

  async function openExternalEtymonsForGroup(groupKey: string, groupLabel: string, groupEntries?: Entry[]) {
    if (!groupKey) return

    if (groupKey.startsWith('__unassigned__:')) {
      if (!groupEntries || groupEntries.length === 0) {
        toast.add({ title: '無法為空組創建詞語', color: 'warning' })
        return
      }
      const savedEntries = groupEntries.filter(e => !(e as any)._isNew)
      if (savedEntries.length === 0) {
        toast.add({ title: '此組僅含未保存詞條，請先保存詞條後再操作域外方音。', color: 'warning' })
        return
      }
      const confirmed = await requestConfirm({
        title: '創建新詞語組',
        message: `此組尚未綁定詞語。是否為 ${groupEntries.length} 條詞條創建新詞語組？`,
        confirmText: '確認創建'
      })
      if (!confirmed) return
      try {
        const firstEntry = savedEntries[0]!
        const entryId = String(firstEntry.id ?? (firstEntry as any)._tempId ?? '')
        if (!entryId) {
          toast.add({ title: '無法獲取詞條 ID', color: 'error' })
          return
        }
        const response = await $fetch<{ success: boolean; data?: { lexemeId?: string } }>(`/api/entries/${entryId}/lexeme`, {
          method: 'PATCH',
          body: { action: 'new' }
        })
        const newLexemeId = response.data?.lexemeId
        if (!newLexemeId) {
          toast.add({ title: '創建詞語組失敗', color: 'error' })
          return
        }

        const othersSaved = savedEntries.slice(1)
        if (othersSaved.length > 0) {
          await Promise.all(
            othersSaved.map((entry) =>
              $fetch(`/api/entries/${entry.id}/lexeme`, {
                method: 'PATCH',
                body: { action: 'set', lexemeId: newLexemeId }
              })
            )
          )
        }
        groupEntries.filter(e => (e as any)._isNew).forEach((e) => {
          ;(e as any).lexemeId = newLexemeId
        })

        await reloadAfterWrite()

        activeExternalEtymonLexemeId.value = newLexemeId
        activeExternalEtymonLexemeLabel.value = groupLabel || ''
        externalEtymonModalOpen.value = true
      } catch (e: any) {
        console.error('Failed to create lexeme for unassigned group:', e)
        toast.add({ title: e?.data?.message || e?.message || '創建詞語組失敗', color: 'error' })
      }
      return
    }

    activeExternalEtymonLexemeId.value = groupKey
    activeExternalEtymonLexemeLabel.value = groupLabel || ''
    externalEtymonModalOpen.value = true
  }

  function openMergeModalForGroup(groupKey: string, groupLabel: string, entryIds: string[]) {
    if (!groupKey || groupKey.startsWith('__unassigned__:')) return
    mergeSourceLexemeId.value = groupKey
    mergeSourceLabel.value = groupLabel || ''
    mergeIsGroupMerge.value = true
    mergeTargetEntryIds.value = entryIds
    lexemeMergeModalOpen.value = true
  }

  function openMergeModalForEntry(entry: Entry) {
    const currentLexemeId = (entry as any).lexemeId
    mergeSourceLexemeId.value = currentLexemeId && !String(currentLexemeId).startsWith('__unassigned__:') ? currentLexemeId : null
    mergeSourceLabel.value = entry.headword?.display || entry.text || ''
    mergeIsGroupMerge.value = false
    mergeTargetEntryIds.value = [String(entry.id || (entry as any)._tempId || '')]
    lexemeMergeModalOpen.value = true
  }

  async function handleLexemeMerge(targetLexemeId: string) {
    if (!mergeTargetEntryIds.value.length || !targetLexemeId || lexemeMerging.value) return
    lexemeMerging.value = true
    try {
      await Promise.all(
        mergeTargetEntryIds.value.map((entryId) =>
          $fetch(`/api/entries/${entryId}/lexeme`, {
            method: 'PATCH',
            body: { action: 'set', lexemeId: targetLexemeId }
          })
        )
      )
      lexemeMergeModalOpen.value = false
      await reloadAfterWrite()
    } catch (e: any) {
      console.error('Failed to merge lexeme:', e)
      toast.add({ title: e?.data?.message || e?.message || '合併失敗', color: 'error' })
    } finally {
      lexemeMerging.value = false
    }
  }

  async function makeEntryNewLexeme(entry: Entry) {
    const id = getEntryIdString(entry)
    if (!id) return
    const confirmed = await requestConfirm({
      title: '拆出成新詞語',
      message: `確定要將「${entry.headword?.display || entry.text || id}」拆出成獨立詞語？`,
      confirmText: '確認拆出'
    })
    if (!confirmed) return
    try {
      await $fetch<{ success: boolean; data?: { lexemeId?: string } }>(`/api/entries/${id}/lexeme`, {
        method: 'PATCH',
        body: { action: 'new' }
      })
      await reloadAfterWrite()
    } catch (e: any) {
      console.error('Failed to make new lexeme:', e)
      toast.add({ title: e?.data?.message || e?.message || '操作失敗', color: 'error' })
    }
  }

  function mobileBatchDelete(entryIds: string[]) {
    if (!entryIds.length) return
    const savedIds = allLoadedPageEntries.value
      .filter(entry => !entry._isNew && entry.id && entryIds.includes(entry.id) && options.canDeleteEntry(entry))
      .map(entry => entry.id!)
    if (!savedIds.length) return
    mobileBatchDeletePendingIds.value = savedIds
    mobileBatchDeleteSheetOpen.value = true
  }

  async function confirmMobileBatchDelete() {
    const savedIds = mobileBatchDeletePendingIds.value
    if (!savedIds.length) return
    mobileBatchDeleteSheetOpen.value = false
    let deletedCount = 0
    let failedCount = 0
    try {
      const results = await Promise.allSettled(
        savedIds.map(async (id) => {
          await $fetch<unknown>(`/api/entries/${id}`, { method: 'DELETE' })
          removeEntryFromLocalStorage(id)
          return id
        })
      )
      for (const r of results) {
        if (r.status === 'fulfilled') deletedCount++
        else failedCount++
      }
      if (deletedCount > 0) {
        mobileResetSelectionTrigger.value++
        await reloadAfterWrite()
      }
      if (failedCount > 0) {
        toast.add({
          title: deletedCount > 0
            ? `已刪除 ${deletedCount} 條，${failedCount} 條刪除失敗`
            : '批量刪除失敗',
          color: 'error'
        })
      }
    } finally {
      mobileBatchDeletePendingIds.value = []
    }
  }

  async function mobileBatchStatusChange(entryIds: string[], status: string) {
    if (!entryIds.length || !status) return
    const validEntries = allLoadedPageEntries.value.filter(e => {
      const id = e.id || (e as any)._tempId || ''
      return entryIds.includes(id) && !e._revisionEditing
    })
    const existingEntries = validEntries.filter(e => !(e as any)._isNew)
    const newEntries = validEntries.filter(e => (e as any)._isNew)

    newEntries.forEach(e => {
      e.status = status as Entry['status']
      e._isDirty = true
    })
    if (newEntries.length > 0) persistDirtyDrafts()

    if (existingEntries.length === 0) return

    let failedCount = 0
    const results = await Promise.allSettled(
      existingEntries.map(async (e) => {
        const prev = e.status
        e.status = status as Entry['status']
        e._isDirty = true
        const ok = await saveEntryChangesInternal(e, { silent: true })
        if (!ok) {
          e.status = prev
          return false
        }
        return true
      })
    )
    for (const r of results) {
      if (r.status !== 'fulfilled' || !r.value) failedCount++
    }
    if (failedCount > 0) {
      toast.add({ title: `批量修改狀態有 ${failedCount} 條失敗`, color: 'error' })
    }
  }

  return {
    savingAll,
    isAnyEntrySaving,
    isEntrySaving,
    confirmDialogOpen,
    confirmDialogTitle,
    confirmDialogMessage,
    confirmDialogConfirmText,
    confirmDialogDanger,
    resolveConfirm,
    externalEtymonModalOpen,
    activeExternalEtymonLexemeId,
    activeExternalEtymonLexemeLabel,
    lexemeMergeModalOpen,
    lexemeMerging,
    mergeSourceLexemeId,
    mergeSourceLabel,
    mergeIsGroupMerge,
    mobileBatchDeleteSheetOpen,
    mobileBatchDeletePendingIds,
    mobileResetSelectionTrigger,
    addNewRow,
    duplicateEntry,
    saveNewEntry,
    saveEntryChanges,
    saveAllChanges,
    cancelEdit,
    withdrawRevision,
    deleteEntry,
    openExternalEtymonsForGroup,
    openMergeModalForGroup,
    openMergeModalForEntry,
    handleLexemeMerge,
    makeEntryNewLexeme,
    mobileBatchDelete,
    confirmMobileBatchDelete,
    mobileBatchStatusChange
  }
}
