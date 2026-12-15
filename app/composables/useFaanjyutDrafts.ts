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

  const storageError = ref('')
  const prefix = () => 'faanjyut:drafts:' + options.getUserId() + ':'

  function storageFailed() {
    storageError.value = '本機草稿未能寫入，離開前請複製文字。'
    options.onStorageError(storageError.value)
  }

  function loadDrafts() {
    if (!options.getUserId() || typeof localStorage === 'undefined') return
    const loaded: Record<string, CellDraft> = {}
    try {
      const key = prefix()
      for (let i = 0; i < localStorage.length; i++) {
        const name = localStorage.key(i)!
        if (name.startsWith(key)) loaded[name.slice(key.length)] = JSON.parse(localStorage.getItem(name)!)
      }
      const previous = localStorage.getItem(key.slice(0, -1))
      if (previous) {
        for (const draft of Object.values(JSON.parse(previous) as Record<string, CellDraft>)) {
          const id = addressKey(draft)
          if (!loaded[id]) {
            loaded[id] = draft
            localStorage.setItem(key + id, JSON.stringify(draft))
          }
        }
        localStorage.removeItem(key.slice(0, -1))
      }
      drafts.value = loaded
    } catch {
      storageFailed()
    }
  }

  function persistDraft(draft: CellDraft) {
    const { lexemeId, columnId, value, baseValue, baseVersion, baseState, restoreNull, updatedAt,
      error, mutationId, sourceKey, representativeChar, definitionSnippet } = draft
    const key = addressKey(draft)
    const entry = { lexemeId, columnId, value, baseValue, baseVersion, baseState, restoreNull, updatedAt,
      error, mutationId, sourceKey, representativeChar, definitionSnippet }
    drafts.value[key] = entry
    try {
      localStorage.setItem(prefix() + key, JSON.stringify(entry))
    } catch {
      storageFailed()
    }
  }

  function forgetDraft(address: CellAddress) {
    const key = addressKey(address)
    if (!drafts.value[key]) return
    delete drafts.value[key]
    try {
      localStorage.removeItem(prefix() + key)
    } catch {
      storageFailed()
    }
  }

  function resetDrafts() {
    drafts.value = {}
    storageError.value = ''
  }

  return { drafts, draftList, storageError, loadDrafts, persistDraft, forgetDraft, resetDrafts }
}
