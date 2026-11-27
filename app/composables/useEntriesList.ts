import type { Ref, Reactive } from 'vue'
import { ref, reactive, computed, onScopeDispose } from 'vue'
import { restoreEntriesFromLocalStorage } from '~/composables/useEntriesLocalStorage'
import { ALL_FILTER_VALUE, SORTABLE_COLUMN_KEYS } from '~/utils/entriesTableConstants'
import type { Entry } from '~/types'
import { deepCopy, type EntryBaselineSnapshot } from '~/composables/useEntryBaseline'
import { CACHE_TTL, clearCacheByKey } from '~/composables/useDataCache'

type EntriesResponse = {
  data: any[]
  total: number
  page: number
  perPage: number
  totalPages: number
  grouped?: boolean
}

const MAX_LIST_CACHE_ENTRIES = 20
const MAX_ALL_CACHE_ENTRIES = 2

function isAbortError(error: any): boolean {
  return (
    error?.name === 'AbortError' ||
    error?.cause?.name === 'AbortError' ||
    (typeof error?.message === 'string' && error.message.toLowerCase().includes('abort'))
  )
}

export function useEntriesList(
  viewMode: Ref<string>,
  searchQuery: Ref<string>,
  filters: Reactive<{ dialect: string; status: string; theme: string | number; createdBy?: string }>,
  sortBy: Ref<string>,
  sortOrder: Ref<'asc' | 'desc'>,
  includeFaanjyut: Ref<boolean>,
  entryBaselineById: Ref<Map<string, any>>,
  makeBaselineSnapshot: (entry: Entry) => EntryBaselineSnapshot,
  applyDraftOntoEntry: (target: Entry, draft: Entry) => void
) {
  const accountId = useAuth().user.value?.id
  const entries = ref<Entry[]>([])
  const aggregatedGroups = ref<Array<{ headwordDisplay: string; headwordNormalized: string; entries: Entry[] }>>([])
  const lexemeGroups = ref<Array<{ headwordDisplay: string; headwordNormalized: string; entries: Entry[] }>>([])
  const loading = ref(true)
  const fetchError = ref<string | null>(null)
  const isAllFetched = ref(false)
  const currentPage = ref(1)
  const pagination = reactive({
    total: 0,
    page: 1,
    perPage: 20,
    totalPages: 0
  })

  // 競態保護：遞增序號 + AbortController
  let activeRequestId = 0
  let activeAbortController: AbortController | null = null
  onScopeDispose(() => {
    activeRequestId += 1
    activeAbortController?.abort()
  })

  // LRU 緩存鍵追蹤（控制 payload.data 體積）
  const listCacheOrder: string[] = []
  const allCacheOrder: string[] = []

  const cacheKey = computed(() => {
    const parts = [
      'entries-list',
      `u:${accountId ?? 'anonymous'}`,
      `v:${viewMode.value}`,
      `q:${searchQuery.value || 'none'}`,
      `r:${filters.dialect || 'all'}`,
      `s:${filters.status || 'all'}`,
      `t:${filters.theme || 'all'}`,
      `c:${filters.createdBy || 'all'}`,
      `fj:${includeFaanjyut.value ? '1' : '0'}`,
      `sb:${sortBy.value}`,
      `so:${sortOrder.value}`,
      `p:${currentPage.value}`,
      `pp:${pagination.perPage}`
    ]
    return parts.join('|')
  })

  const allFetchCacheKey = computed(() => {
    const parts = [
      'entries-all',
      `u:${accountId ?? 'anonymous'}`,
      `v:${viewMode.value}`,
      `q:${searchQuery.value || 'none'}`,
      `r:${filters.dialect || 'all'}`,
      `s:${filters.status || 'all'}`,
      `t:${filters.theme || 'all'}`,
      `c:${filters.createdBy || 'all'}`,
      `fj:${includeFaanjyut.value ? '1' : '0'}`,
      `sb:${sortBy.value}`,
      `so:${sortOrder.value}`
    ]
    return parts.join('|')
  })

  function writeCachedResponse(key: string, response: EntriesResponse, orderList: string[], maxSize: number) {
    const nuxtApp = useNuxtApp()
    const tsKey = `_ts_${key}`
    nuxtApp.payload.data[key] = response
    nuxtApp.payload.data[tsKey] = Date.now()

    const existingIdx = orderList.indexOf(key)
    if (existingIdx >= 0) orderList.splice(existingIdx, 1)
    orderList.push(key)

    while (orderList.length > maxSize) {
      const evicted = orderList.shift()
      if (evicted) {
        delete nuxtApp.payload.data[evicted]
        delete nuxtApp.payload.data[`_ts_${evicted}`]
      }
    }
  }

  function buildBaseQuery(requestViewMode: string): Record<string, any> {
    const query: Record<string, any> = {
      sortBy: sortBy.value,
      sortOrder: sortOrder.value
    }

    if (searchQuery.value) query.query = searchQuery.value
    if (filters.dialect && filters.dialect !== ALL_FILTER_VALUE) query.dialectName = filters.dialect
    if (filters.status && filters.status !== ALL_FILTER_VALUE) query.status = filters.status
    if (filters.theme && filters.theme !== ALL_FILTER_VALUE) query.themeIdL3 = Number(filters.theme)
    if (filters.createdBy) query.createdBy = filters.createdBy
    if (includeFaanjyut.value) query.includeFaanjyut = true

    if (requestViewMode === 'aggregated') query.groupBy = 'headword'
    if (requestViewMode === 'lexeme') query.groupBy = 'lexeme'
    return query
  }

  function startRequest(): { reqId: number; signal: AbortSignal; requestViewMode: string } {
    activeAbortController?.abort()
    activeAbortController = new AbortController()
    activeRequestId += 1
    return {
      reqId: activeRequestId,
      signal: activeAbortController.signal,
      requestViewMode: viewMode.value
    }
  }

  async function fetchAllEntries() {
    isAllFetched.value = true
    loading.value = true
    fetchError.value = null
    const { reqId, signal, requestViewMode } = startRequest()

    try {
      const key = allFetchCacheKey.value
      const nuxtApp = useNuxtApp()
      const tsKey = `_ts_${key}`

      const cached = nuxtApp.payload.data[key] as EntriesResponse | undefined
      const timestamp = nuxtApp.payload.data[tsKey] as number | undefined

      let response: EntriesResponse
      if (cached !== undefined && timestamp && Date.now() - timestamp < CACHE_TTL.entries) {
        response = cached
      } else {
        const query = { ...buildBaseQuery('flat'), all: true }
        const groupSortOrder = sortOrder.value
        const fetchPage = (page: number) => $fetch<EntriesResponse>('/api/entries', {
          query: { ...query, page },
          signal,
          retry: 1,
          retryStatusCodes: [429],
          retryDelay: ({ response }) => Number(response?.headers.get('Retry-After') ?? 1) * 1000
        })
        const firstPage = await fetchPage(1)
        const data = [...firstPage.data]
        for (let page = 2; page <= firstPage.totalPages; page++) {
          const next = await fetchPage(page)
          data.push(...next.data)
        }
        if (requestViewMode === 'flat') {
          response = { ...firstPage, data, page: 1, perPage: data.length, totalPages: 1 }
        } else {
          const groups = new Map<string, { headwordDisplay: string; headwordNormalized: string; entries: any[] }>()
          for (const entry of data) {
            const groupKey = requestViewMode === 'lexeme'
              ? entry.lexemeId || `__unassigned__:${entry.id}`
              : entry.headword?.normalized ?? entry.headword?.display ?? ''
            let group = groups.get(groupKey)
            if (!group) {
              group = { headwordNormalized: groupKey, headwordDisplay: entry.headword?.display ?? '—', entries: [] }
              groups.set(groupKey, group)
            }
            group.entries.push(entry)
          }
          const grouped = [...groups.values()].sort((a, b) => {
            const comparison = a.headwordNormalized < b.headwordNormalized ? -1 : a.headwordNormalized > b.headwordNormalized ? 1 : 0
            return groupSortOrder === 'asc' ? comparison : -comparison
          })
          response = { data: grouped, total: grouped.length, page: 1, perPage: grouped.length, totalPages: 1, grouped: true }
        }
        if (reqId !== activeRequestId) return
        writeCachedResponse(key, response, allCacheOrder, MAX_ALL_CACHE_ENTRIES)
      }

      if (reqId !== activeRequestId) return
      processResponse(response, requestViewMode)
    } catch (error: any) {
      if (isAbortError(error) || reqId !== activeRequestId) return
      console.error('Failed to fetch all entries:', error)
      fetchError.value = error?.data?.message || error?.message || '載入詞條失敗，請重試'
    } finally {
      if (reqId === activeRequestId) {
        loading.value = false
        activeAbortController = null
      }
    }
  }

  function processResponse(response: EntriesResponse, requestViewMode: string) {
    // 深拷貝緩存回應，避免行內編輯就地污染 nuxtApp.payload.data
    if (response.grouped && Array.isArray(response.data)) {
      const nextGroups = response.data.map((g: any) => ({
        headwordDisplay: g.headwordDisplay ?? g.headwordNormalized ?? '',
        headwordNormalized: g.headwordNormalized ?? g.headwordDisplay ?? '',
        entries: (g.entries ?? []).map((e: any) => ({ ...deepCopy(e), _isNew: false, _isDirty: false } as Entry))
      }))
      const nextBaseline = new Map<string, any>()
      nextGroups.forEach((g: any) => g.entries.forEach((e: any) => nextBaseline.set(String(e.id ?? ''), makeBaselineSnapshot(e))))
      entryBaselineById.value = nextBaseline

      if (requestViewMode === 'lexeme') {
        lexemeGroups.value = nextGroups
        aggregatedGroups.value = []
      } else {
        aggregatedGroups.value = nextGroups
        lexemeGroups.value = []
      }
      entries.value = []
    } else {
      const nextEntries = response.data.map((e: any) => ({ ...deepCopy(e), _isNew: false, _isDirty: false } as Entry))
      const nextBaseline = new Map<string, any>()
      nextEntries.forEach((e: any) => nextBaseline.set(String(e.id ?? ''), makeBaselineSnapshot(e)))
      entryBaselineById.value = nextBaseline

      entries.value = nextEntries
      aggregatedGroups.value = []
      lexemeGroups.value = []
    }

    const restoredEntries = accountId ? restoreEntriesFromLocalStorage(accountId) : []
    const canInsertOrphans =
      currentPage.value === 1 &&
      !searchQuery.value &&
      filters.dialect === ALL_FILTER_VALUE &&
      filters.status === ALL_FILTER_VALUE &&
      filters.theme === ALL_FILTER_VALUE

    if (restoredEntries.length > 0) {
      if (requestViewMode === 'aggregated' || requestViewMode === 'lexeme') {
        restoredEntries.forEach((restoredEntry) => {
          const restoredId = String((restoredEntry as any).id ?? '')
          let applied = false
          if (restoredId) {
            const base = requestViewMode === 'lexeme' ? lexemeGroups.value : aggregatedGroups.value
            for (const g of base) {
              const hit = g.entries.find(e => String((e as any).id ?? '') === restoredId)
              if (hit) {
                applyDraftOntoEntry(hit, restoredEntry)
                applied = true
                break
              }
            }
          }
          if (!applied && canInsertOrphans) entries.value.unshift(restoredEntry)
        })
      } else {
        restoredEntries.forEach((restoredEntry) => {
          const restoredId = String((restoredEntry as any).id ?? '')
          const hit = restoredId ? entries.value.find(e => String((e as any).id ?? '') === restoredId) : null
          if (hit) applyDraftOntoEntry(hit, restoredEntry)
          else if (canInsertOrphans) entries.value.unshift(restoredEntry)
        })
      }
    }

    pagination.total = response.total
    pagination.page = response.page
    pagination.totalPages = response.totalPages
  }

  async function fetchEntries() {
    isAllFetched.value = false
    loading.value = true
    fetchError.value = null
    const { reqId, signal, requestViewMode } = startRequest()

    try {
      const key = cacheKey.value
      const nuxtApp = useNuxtApp()
      const tsKey = `_ts_${key}`

      const cached = nuxtApp.payload.data[key] as EntriesResponse | undefined
      const timestamp = nuxtApp.payload.data[tsKey] as number | undefined

      let response: EntriesResponse
      if (cached !== undefined && timestamp && Date.now() - timestamp < CACHE_TTL.entries) {
        response = cached
      } else {
        const query = {
          ...buildBaseQuery(requestViewMode),
          page: currentPage.value,
          perPage: pagination.perPage
        }
        response = await $fetch<EntriesResponse>('/api/entries', { query, signal })
        if (reqId !== activeRequestId) return
        writeCachedResponse(key, response, listCacheOrder, MAX_LIST_CACHE_ENTRIES)
      }

      if (reqId !== activeRequestId) return
      processResponse(response, requestViewMode)
    } catch (error: any) {
      if (isAbortError(error) || reqId !== activeRequestId) return
      console.error('Failed to fetch entries:', error)
      fetchError.value = error?.data?.message || error?.message || '載入詞條失敗，請重試'
    } finally {
      if (reqId === activeRequestId) {
        loading.value = false
        activeAbortController = null
      }
    }
  }

  function handleSearch() {
    currentPage.value = 1
    if (isAllFetched.value) return fetchAllEntries()
    return fetchEntries()
  }

  function handleSort(key: string) {
    if (!SORTABLE_COLUMN_KEYS.includes(key as any)) return
    if (sortBy.value === key) {
      sortOrder.value = sortOrder.value === 'asc' ? 'desc' : 'asc'
    } else {
      sortBy.value = key
      sortOrder.value = 'asc'
    }
    if (isAllFetched.value) return fetchAllEntries()
    return fetchEntries()
  }

  function invalidateCache() {
    clearCacheByKey('entries-list')
    clearCacheByKey('entries-all')
    listCacheOrder.length = 0
    allCacheOrder.length = 0
  }

  return {
    entries,
    aggregatedGroups,
    lexemeGroups,
    loading,
    fetchError,
    isAllFetched,
    currentPage,
    pagination,
    fetchEntries,
    fetchAllEntries,
    handleSearch,
    handleSort,
    invalidateCache
  }
}
