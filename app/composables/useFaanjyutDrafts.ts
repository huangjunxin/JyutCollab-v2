import { computed, ref, reactive } from 'vue'
import type { CellAddress, CellDraft, WorkspaceCell } from '~/types/faanjyut-workspace'
import { faanJyutCellInputValue } from '~/utils/faanjyutFormat'

export interface CommentDraft {
  userId?: string
  lexemeId: string
  columnId?: string
  label?: string
  body: string
}

export function useCommentDrafts() {
  return useState('fj-comment-drafts', () => new Map<string, CommentDraft>()).value
}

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
  const unsaved = reactive(new Set<string>())
  const prefix = () => 'faanjyut:drafts:' + options.getUserId() + ':'

  function storageFailed() {
    storageError.value = '本機草稿未能寫入，離開前請複製文字。'
    options.onStorageError(storageError.value)
  }

  function flush(key: string) {
    try {
      const entry = drafts.value[key]
      if (entry) localStorage.setItem(prefix() + key, JSON.stringify(entry))
      else localStorage.removeItem(prefix() + key)
      unsaved.delete(key)
      if (!unsaved.size) storageError.value = ''
    } catch {
      unsaved.add(key)
      storageFailed()
    }
  }

  function retryStorage() {
    if (unsaved.size) unsaved.forEach(flush)
    else loadDrafts()
  }

  function loadDrafts() {
    if (!options.getUserId() || typeof window === 'undefined' && typeof localStorage === 'undefined') return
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
      for (const key of unsaved) {
        const entry = drafts.value[key]
        if (entry) loaded[key] = entry
        else delete loaded[key]
      }
      drafts.value = loaded
      if (!unsaved.size) storageError.value = ''
    } catch {
      storageFailed()
    }
  }

  function persistDraft(draft: CellDraft) {
    const { lexemeId, columnId, value, baseValue, baseVersion, baseState, restoreNull, updatedAt,
      error, cursor, conflict, mutationId, sourceKey, representativeChar, definitionSnippet } = draft
    const key = addressKey(draft)
    const entry = { lexemeId, columnId, value, baseValue, baseVersion, baseState, restoreNull, updatedAt,
      error, cursor, conflict, mutationId, sourceKey, representativeChar, definitionSnippet }
    drafts.value[key] = entry
    flush(key)
  }

  function forgetDraft(address: CellAddress) {
    const key = addressKey(address)
    if (!drafts.value[key]) return
    delete drafts.value[key]
    flush(key)
  }

  function resetDrafts() {
    drafts.value = {}
    unsaved.clear()
    storageError.value = ''
  }

  return { drafts, draftList, unsaved, storageError, retryStorage, loadDrafts, persistDraft, forgetDraft, resetDrafts }
}
