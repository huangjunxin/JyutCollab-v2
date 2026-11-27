import type { Entry } from '~/types'
import { deepCopy } from '~/composables/useEntryBaseline'

const STORAGE_KEY = 'jyutcollab-entries-draft'
const DEBOUNCE_MS = 500

let debounceTimer: ReturnType<typeof setTimeout> | null = null
let pendingEntriesByKey: Map<string, any> | null = null
let pendingStorageKey: string | null = null

function storageKey(userId: string) {
  return `${STORAGE_KEY}:${userId}`
}

function getDraftKey(entry: any): string {
  return String(entry?.id ?? entry?._tempId ?? '')
}

function flushPendingDrafts() {
  if (debounceTimer) clearTimeout(debounceTimer)
  debounceTimer = null
  const pending = pendingEntriesByKey
  const key = pendingStorageKey
  pendingEntriesByKey = null
  pendingStorageKey = null
  if (!pending || !key || typeof window === 'undefined') return

  const entriesToSave = Array.from(pending.values())
  try {
    // 合併其他頁已存草稿，不誤刪他頁未保存條目
    const stored = localStorage.getItem(key)
    const parsed: any[] = stored ? JSON.parse(stored) : []
    const byKey = new Map<string, any>()

    if (Array.isArray(parsed)) {
      parsed.forEach((e) => {
        const k = getDraftKey(e)
        if (k) byKey.set(k, e)
      })
    }

    entriesToSave.forEach((e) => {
      const k = getDraftKey(e)
      if (k) byKey.set(k, e)
    })

    const merged = Array.from(byKey.values())
    if (merged.length === 0) localStorage.removeItem(key)
    else localStorage.setItem(key, JSON.stringify(merged))
  } catch (error) {
    console.error('Failed to save entries to localStorage:', error)
    try {
      localStorage.removeItem(key)
      if (entriesToSave.length > 0) {
        localStorage.setItem(key, JSON.stringify(entriesToSave))
      }
    } catch (e) {
      console.error('Failed to save entries after cleanup:', e)
    }
  }
}

/**
 * 保存詞條草稿到本地儲存
 */
export function saveEntriesToLocalStorage(userId: string, entries: Entry[]) {
  const key = storageKey(userId)
  if (pendingStorageKey && pendingStorageKey !== key) {
    flushPendingDrafts()
  }
  const draftEntries = entries.filter(
    (e) => (e as any)._isNew || e._isDirty
  )

  const nextPending = new Map<string, any>()
  for (const entry of draftEntries) {
    const cloned = deepCopy(entry) as any
    const key = getDraftKey(cloned)
    if (key) nextPending.set(key, cloned)
  }

  pendingEntriesByKey = nextPending
  pendingStorageKey = key
  if (debounceTimer) {
    clearTimeout(debounceTimer)
    debounceTimer = null
  }
  if (nextPending.size === 0) return

  debounceTimer = setTimeout(flushPendingDrafts, DEBOUNCE_MS)
}

/**
 * 從本地儲存恢復詞條草稿
 */
export function restoreEntriesFromLocalStorage(userId: string): Entry[] {
  if (typeof window === 'undefined') return []

  const key = storageKey(userId)
  if (pendingStorageKey === key) flushPendingDrafts()
  try {
    const stored = localStorage.getItem(key)
    if (!stored) return []

    const parsed = JSON.parse(stored)
    if (!Array.isArray(parsed)) return []

    return parsed.map((entry: any) => ({
      ...entry,
      _isNew: entry._isNew ?? false,
      _isDirty: entry._isDirty ?? false
    })) as Entry[]
  } catch (error) {
    console.error('Failed to restore entries from localStorage:', error)
    return []
  }
}

/**
 * 清除本地儲存嘅詞條草稿（同步取消未執行的防抖定時器）
 */
export function clearEntriesLocalStorage(userId: string) {
  const key = storageKey(userId)
  if (pendingStorageKey !== key) {
    if (typeof window !== 'undefined') localStorage.removeItem(key)
    return
  }
  if (debounceTimer) {
    clearTimeout(debounceTimer)
    debounceTimer = null
  }
  pendingEntriesByKey = null
  pendingStorageKey = null
  if (typeof window !== 'undefined') {
    localStorage.removeItem(key)
  }
}

/**
 * 清除特定詞條嘅本地儲存（保存成功或取消後調用，同步從防抖佇列剔除避免殭屍草稿復活）
 */
export function removeEntryFromLocalStorage(userId: string, entryId: string | number) {
  const key = storageKey(userId)
  const target = String(entryId)
  if (pendingStorageKey === key && pendingEntriesByKey) {
    pendingEntriesByKey.delete(target)
    for (const [k, v] of pendingEntriesByKey.entries()) {
      if (String(v?.id) === target || String(v?._tempId) === target) {
        pendingEntriesByKey.delete(k)
      }
    }
    if (pendingEntriesByKey.size === 0 && debounceTimer) {
      clearTimeout(debounceTimer)
      debounceTimer = null
      pendingEntriesByKey = null
      pendingStorageKey = null
    }
  }

  if (typeof window === 'undefined') return

  try {
    const stored = localStorage.getItem(key)
    if (!stored) return

    const parsed = JSON.parse(stored)
    if (!Array.isArray(parsed)) return

    const filtered = parsed.filter(
      (e: any) => String(e.id) !== target && String(e._tempId) !== target
    )

    if (filtered.length === 0) {
      localStorage.removeItem(key)
    } else {
      localStorage.setItem(key, JSON.stringify(filtered))
    }
  } catch (error) {
    console.error('Failed to remove entry from localStorage:', error)
  }
}
