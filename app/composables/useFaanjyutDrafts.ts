import { computed, ref } from 'vue'
import type { CellAddress, CellDraft, WorkspaceCell } from '~/types/faanjyut-workspace'
import { faanJyutCellInputValue } from '~/utils/faanjyutFormat'

export const addressKey = (address: CellAddress) => `${address.lexemeId}:${address.columnId}`

export const sameCell = (a: CellAddress | null, b: CellAddress | null) =>
  !!a && !!b && addressKey(a) === addressKey(b)

export const cellValue = (cell?: WorkspaceCell) => faanJyutCellInputValue(cell)

export function useFaanjyutDrafts(options: {
  getUserId: () => string | undefined
  onStorageError: (message: string) => void
}) {
  const drafts = ref<Record<string, CellDraft>>({})

  const draftList = computed(() =>
    Object.values(drafts.value).sort((a, b) => b.updatedAt - a.updatedAt),
  )

  function draftStorageKey(): string | null {
    const uid = options.getUserId()
    return uid ? `faanjyut:drafts:${uid}` : null
  }

  function loadDrafts() {
    const key = draftStorageKey()
    if (!key || typeof localStorage === 'undefined') {
      drafts.value = {}
      return
    }
    try {
      const raw = localStorage.getItem(key)
      const parsed = raw ? JSON.parse(raw) : {}
      drafts.value =
        parsed && typeof parsed === 'object' && !Array.isArray(parsed)
          ? (parsed as Record<string, CellDraft>)
          : {}
    } catch {
      try {
        localStorage.removeItem(key)
      } catch {}
      drafts.value = {}
    }
  }

  function syncStorage(errorMessage: string) {
    const key = draftStorageKey()
    if (!key || typeof localStorage === 'undefined') return
    try {
      localStorage.setItem(key, JSON.stringify(drafts.value))
    } catch {
      options.onStorageError(errorMessage)
    }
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
    syncStorage('瀏覽器未能保存草稿，請先複製文字。')
  }

  function forgetDraft(address: CellAddress) {
    delete drafts.value[addressKey(address)]
    syncStorage('瀏覽器未能更新草稿記錄。')
  }

  function resetDrafts() {
    drafts.value = {}
  }

  return {
    drafts,
    draftList,
    loadDrafts,
    persistDraft,
    forgetDraft,
    resetDrafts,
  }
}
