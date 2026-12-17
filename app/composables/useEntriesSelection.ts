import type { ComputedRef } from 'vue'
import { ref, computed, watch } from 'vue'
import { getEntryKey } from '~/utils/entryKey'
import type { Entry } from '~/types'

export function useEntriesSelection(
  currentPageEntries: ComputedRef<Entry[]>,
  reloadEntries: () => Promise<void>,
  invalidateCache: () => void,
  canDeleteEntry?: (entry: Entry) => boolean
) {
  const selectedEntryIds = ref<Set<string>>(new Set())

  // 翻頁或列表變更時，剔除不在當前頁的無效選取，保持計數與實際操作一致（ENT-22）
  watch(currentPageEntries, (list) => {
    if (selectedEntryIds.value.size === 0) return
    const currentKeys = new Set(list.map(e => String(getEntryKey(e))))
    const pruned = new Set([...selectedEntryIds.value].filter(id => currentKeys.has(id)))
    if (pruned.size !== selectedEntryIds.value.size) {
      selectedEntryIds.value = pruned
    }
  })

  const selectAllChecked = computed(() => {
    if (currentPageEntries.value.length === 0) return false
    return currentPageEntries.value.every((e) => selectedEntryIds.value.has(String(getEntryKey(e))))
  })
  const selectAllIndeterminate = computed(() => {
    const n = currentPageEntries.value.filter((e) => selectedEntryIds.value.has(String(getEntryKey(e)))).length
    return n > 0 && n < currentPageEntries.value.length
  })
  const selectedCount = computed(() =>
    currentPageEntries.value.filter((e) => selectedEntryIds.value.has(String(getEntryKey(e)))).length
  )
  const selectedSavedEntries = computed(() =>
    currentPageEntries.value.filter(
      (e) => e.id && !e._isNew && selectedEntryIds.value.has(String(e.id)) && (!canDeleteEntry || canDeleteEntry(e))
    )
  )

  function isEntrySelected(entry: Entry) {
    return selectedEntryIds.value.has(String(getEntryKey(entry)))
  }
  function toggleSelectEntry(entry: Entry, event?: Event) {
    event?.stopPropagation()
    const key = String(getEntryKey(entry))
    const next = new Set(selectedEntryIds.value)
    if (next.has(key)) next.delete(key)
    else next.add(key)
    selectedEntryIds.value = next
  }
  function toggleSelectAll() {
    if (selectAllChecked.value) {
      const onPage = new Set(currentPageEntries.value.map((e) => String(getEntryKey(e))))
      selectedEntryIds.value = new Set([...selectedEntryIds.value].filter((id) => !onPage.has(id)))
    } else {
      const next = new Set(selectedEntryIds.value)
      currentPageEntries.value.forEach((e) => next.add(String(getEntryKey(e))))
      selectedEntryIds.value = next
    }
  }
  function clearSelection() {
    selectedEntryIds.value = new Set()
  }

  const headerCheckboxRef = ref<HTMLInputElement | null>(null)
  watch(selectAllIndeterminate, (val) => {
    if (headerCheckboxRef.value) headerCheckboxRef.value.indeterminate = val
  }, { immediate: true })

  const toast = useToast()
  const batchDeleting = ref(false)
  const deleteConfirmOpen = ref(false)

  function batchDeleteSelected() {
    if (selectedSavedEntries.value.length === 0) return
    deleteConfirmOpen.value = true
  }

  async function confirmBatchDelete() {
    const toDelete = [...selectedSavedEntries.value]
    if (toDelete.length === 0) return
    deleteConfirmOpen.value = false
    batchDeleting.value = true
    let deletedCount = 0
    let failedCount = 0
    let lastErrorMessage = ''

    try {
      for (const entry of toDelete) {
        try {
          await $fetch<unknown>(`/api/entries/${entry.id}`, { method: 'DELETE' })
          deletedCount += 1
          selectedEntryIds.value = new Set([...selectedEntryIds.value].filter((id) => id !== String(entry.id)))
        } catch (error: any) {
          failedCount += 1
          lastErrorMessage = error?.data?.message || error?.message || '批量刪除失敗'
          console.error('Batch delete failed for entry:', entry.id, error)
        }
      }

      if (failedCount === 0 && deletedCount > 0) {
        clearSelection()
        toast.add({ title: `已成功刪除 ${deletedCount} 條詞條`, color: 'success', icon: 'i-heroicons-check-circle' })
      } else if (deletedCount > 0 && failedCount > 0) {
        toast.add({
          title: `已刪除 ${deletedCount} 條，${failedCount} 條刪除失敗`,
          description: lastErrorMessage,
          color: 'warning',
          icon: 'i-heroicons-exclamation-triangle'
        })
      } else if (failedCount > 0) {
        toast.add({ title: lastErrorMessage || '批量刪除失敗', color: 'error', icon: 'i-heroicons-exclamation-circle' })
      }
    } finally {
      if (deletedCount > 0) {
        invalidateCache()
        await reloadEntries()
      }
      batchDeleting.value = false
    }
  }

  function cancelBatchDelete() {
    deleteConfirmOpen.value = false
  }

  return {
    selectedEntryIds,
    selectAllChecked,
    selectAllIndeterminate,
    selectedCount,
    selectedSavedEntries,
    isEntrySelected,
    toggleSelectEntry,
    toggleSelectAll,
    clearSelection,
    batchDeleting,
    deleteConfirmOpen,
    batchDeleteSelected,
    confirmBatchDelete,
    cancelBatchDelete,
    headerCheckboxRef
  }
}
