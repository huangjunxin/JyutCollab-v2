<template>
  <div>
    <!-- Page header -->
    <div class="mb-6">
      <div class="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h1 class="jc-serif text-2xl font-bold text-gray-900 dark:text-white flex items-center gap-3">
            <div class="w-10 h-10 aspect-square flex items-center justify-center bg-[var(--jc-accent-soft-strong)] border border-[var(--jc-accent)]">
              <UIcon name="i-heroicons-clipboard-document-check" class="w-6 h-6 text-[var(--jc-accent)]" />
            </div>
            審核隊列
          </h1>
          <p class="mt-1 text-sm text-gray-500 dark:text-gray-400">
            {{ reviewTab === 'entries' ? statusCountLabel : '待審核修訂' }}
            <span class="font-semibold text-amber-600 dark:text-amber-400">{{ activeTotal }}</span>
            個
          </p>
        </div>
        <div class="flex items-center gap-2 flex-wrap">
          <UButton
            :color="reviewTab === 'entries' ? 'primary' : 'neutral'"
            :variant="reviewTab === 'entries' ? 'solid' : 'ghost'"
            @click="setReviewTab('entries')"
          >
            詞條審核
          </UButton>
          <UButton
            :color="reviewTab === 'revisions' ? 'primary' : 'neutral'"
            :variant="reviewTab === 'revisions' ? 'solid' : 'ghost'"
            @click="setReviewTab('revisions')"
          >
            修訂審核
            <UBadge color="neutral" variant="subtle" size="xs" class="ml-1">
              {{ revisionPagination.total }}
            </UBadge>
          </UButton>
        </div>
      </div>
    </div>

    <!-- Search and filters -->
    <SharedSearchFilterBar
      v-model:search-query="searchQuery"
      v-model:filter-user="filterUser"
      v-model:filter-dialect="filterDialect"
      v-model:filter-theme="filterTheme"
      v-model:filter-status="filterStatus"
      :user-filter-options="userFilterOptions"
      :dialect-options="dialectOptions"
      :theme-filter-options="themeFilterOptions"
      :status-options="statusOptions"
      :show-status-filter="reviewTab === 'entries'"
      :all-filter-value="ALL_FILTER_VALUE"
      @search="handleSearch"
    />

    <!-- Error state -->
    <div v-if="activeError" class="text-center py-16 bg-white dark:bg-slate-800 border border-[var(--jc-border)] dark:border-[var(--jc-dark-border)] shadow-[var(--jc-shadow-hard)]">
      <div class="inline-flex items-center justify-center w-20 h-20 rounded-full bg-red-100 dark:bg-red-900/30 mb-4">
        <UIcon name="i-heroicons-exclamation-triangle" class="w-10 h-10 text-red-500" />
      </div>
      <h3 class="text-lg font-semibold text-gray-900 dark:text-white mb-2">載入失敗</h3>
      <p class="text-gray-500 dark:text-gray-400 mb-4">{{ activeErrorMessage || '無法載入審核隊列，請檢查網絡後重新整理頁面' }}</p>
      <UButton color="primary" size="sm" @click="refreshActive">重新載入</UButton>
    </div>

    <!-- Loading state -->
    <div v-else-if="activeLoading" class="flex flex-col items-center justify-center py-20">
      <div class="relative">
        <div class="w-12 h-12 border-4 border-gray-200 dark:border-gray-700 rounded-full"></div>
        <div class="w-12 h-12 border-4 border-amber-500 border-t-transparent rounded-full animate-spin absolute top-0 left-0"></div>
      </div>
      <p class="mt-4 text-gray-500 dark:text-gray-400">加載中...</p>
    </div>

    <!-- Empty state -->
    <div v-else-if="activeEmpty" class="text-center py-16 bg-white dark:bg-slate-800 border border-[var(--jc-border)] dark:border-[var(--jc-dark-border)] shadow-[var(--jc-shadow-hard)]">
      <div class="inline-flex items-center justify-center w-20 h-20 rounded-full bg-green-100 dark:bg-green-900/30 mb-4">
        <UIcon name="i-heroicons-check-circle" class="w-10 h-10 text-green-500" />
      </div>
      <h3 class="text-lg font-semibold text-gray-900 dark:text-white mb-2">
        {{ reviewTab === 'entries'
          ? (filters.status === 'pending_review' ? '審核隊列已清空' : '沒有符合條件的詞條')
          : '修訂隊列已清空' }}
      </h3>
      <p class="text-gray-500 dark:text-gray-400">
        {{ reviewTab === 'entries'
          ? (filters.status === 'pending_review' ? '所有詞條都已審核完畢' : '請調整篩選條件再試')
          : '目前沒有待審核修訂' }}
      </p>
    </div>

    <!-- Entry list (DictCard-style)，復用 EntryDetailCard -->
    <div v-else-if="reviewTab === 'entries'" class="space-y-4">
      <div
        v-for="entry in entryList"
        :key="entry.id"
        class="review-dict-card review-dict-card-sans transition-transform hover:-translate-x-0.5 hover:-translate-y-0.5 overflow-hidden"
      >
        <EntriesEntryDetailCard :display-entry="entryToDisplay(entry)">
          <template #actions>
            <div
              v-if="entry.status === 'pending_review' && (user?.role === 'admin' || entry.createdBy !== user?.id)"
              class="flex gap-2 flex-shrink-0"
            >
              <UButton
                color="success"
                size="md"
                icon="i-heroicons-check"
                :loading="processing === entry.id && action === 'approve'"
                @click="handleApprove(entry.id)"
              >
                通過
              </UButton>
              <UButton
                color="error"
                variant="soft"
                size="md"
                icon="i-heroicons-x-mark"
                :loading="processing === entry.id && action === 'reject'"
                @click="showRejectModal(entry)"
              >
                拒絕
              </UButton>
            </div>
          </template>
        </EntriesEntryDetailCard>
      </div>

      <!-- Pagination -->
      <div class="flex justify-center mt-6">
        <UPagination
          v-model:page="currentPage"
          :total="pagination.total"
          :items-per-page="pagination.perPage"
        />
      </div>
    </div>

    <div v-else class="space-y-4">
      <div
        v-for="revision in revisionList"
        :key="revision.id"
        class="review-dict-card review-dict-card-sans transition-transform hover:-translate-x-0.5 hover:-translate-y-0.5 overflow-hidden"
      >
        <EntriesEntryDetailCard :display-entry="entryToDisplay(revisionProposedEntry(revision))">
          <template #diff>
            <EntriesEntryRevisionDiff
              :before="revision.entry"
              :after="revisionProposedEntry(revision)"
              class="mb-4"
            />
            <p v-if="revision.note" class="mb-4 px-3 py-2 bg-blue-50 dark:bg-blue-900/20 border-l-4 border-blue-400 text-sm text-gray-700 dark:text-gray-300">
              修訂說明：{{ revision.note }}
            </p>
          </template>
          <template #actions>
            <div class="flex flex-col items-end gap-1">
              <div v-if="user?.role === 'admin' || revision.submittedBy !== user?.id" class="flex gap-2">
                <UButton
                  color="success"
                  size="md"
                  icon="i-heroicons-check"
                  :loading="processingRevisionId === revision.id && revisionAction === 'approve'"
                  :disabled="revision.stale"
                  @click="handleApproveRevision(revision)"
                >
                  通過
                </UButton>
                <UButton
                  color="error"
                  variant="soft"
                  size="md"
                  icon="i-heroicons-x-mark"
                  :loading="processingRevisionId === revision.id && revisionAction === 'reject'"
                  @click="showRejectRevisionModal(revision)"
                >
                  拒絕
                </UButton>
              </div>
              <p class="text-xs text-gray-500 dark:text-gray-400">
                <span>提交者：{{ revision.submittedByName }}</span>
                <time class="ml-2" :datetime="revision.submittedAt">{{ formatReviewDate(revision.submittedAt) }}</time>
              </p>
              <p v-if="revision.stale" class="text-xs text-red-500">
                詞條已更新或狀態已變更，此修訂已失效，請拒絕並通知提交者重新提交
              </p>
            </div>
          </template>
        </EntriesEntryDetailCard>
      </div>

      <div class="flex justify-center mt-6">
        <UPagination
          v-model:page="revisionPage"
          :total="revisionPagination.total"
          :items-per-page="revisionPagination.perPage"
        />
      </div>
    </div>

    <!-- Reject Modal -->
    <UModal v-model:open="rejectModalOpen">
      <template #content>
        <UCard class="jc-modal-card w-full max-w-lg rounded-none [&>*]:rounded-none">
          <template #header>
            <div class="flex items-center gap-2">
              <UIcon name="i-heroicons-exclamation-triangle" class="w-5 h-5 text-red-500" />
              <h3 class="text-lg font-semibold text-gray-900 dark:text-white">
                {{ rejectTarget?.kind === 'revision' ? '拒絕修訂' : '拒絕詞條' }}
              </h3>
            </div>
          </template>

          <div v-if="rejectTarget" class="mb-4 p-3 bg-gray-50 dark:bg-gray-800 border border-gray-200 dark:border-gray-700">
            <p class="jc-headword-rare-font font-medium text-gray-900 dark:text-white">
              {{ rejectTarget.headword }}
            </p>
          </div>

          <div>
            <label for="review-reject-reason" class="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2">
              拒絕理由 <span class="text-red-500">*</span>
            </label>
            <UTextarea
              id="review-reject-reason"
              v-model="rejectReason"
              placeholder="請説明拒絕原因，幫助貢獻者改進..."
              :rows="5"
              class="w-full"
            />
          </div>

          <template #footer>
            <div class="flex flex-col sm:flex-row justify-end gap-2">
              <UButton color="neutral" variant="ghost" class="rounded-none [&>*]:rounded-none" @click="closeRejectModal">
                取消
              </UButton>
              <UButton
                color="error"
                :loading="rejecting"
                :disabled="!rejectReason.trim()"
                class="rounded-none [&>*]:rounded-none"
                @click="handleReject"
              >
                確認拒絕
              </UButton>
            </div>
          </template>
        </UCard>
      </template>
    </UModal>
  </div>
</template>

<script setup lang="ts">
import type { Entry } from '~/types'
import { useAuth } from '~/composables/useAuth'
import { useSearchFilters } from '~/composables/useSearchFilters'
import { useAgentActions } from '~/composables/useAgentActions'
import { useAgentPageContext } from '~/composables/useAgentPageContext'
import { entryToDisplay } from '~/composables/useEntryDisplay'

definePageMeta({
  layout: 'default',
  middleware: ['reviewer'],
  name: 'review-index'
})

const route = useRoute()
const toast = useToast()
const { user } = useAuth()

const currentPage = ref(1)
const processing = ref<string | null>(null)
const action = ref<string | null>(null)
const reviewTab = ref<'entries' | 'revisions'>('entries')

const {
  searchQuery,
  filters,
  ALL_FILTER_VALUE,
  filterDialect,
  filterStatus,
  filterTheme,
  filterUser,
  dialectOptions,
  statusOptions,
  themeFilterOptions,
  userFilterOptions,
  fetchContributors
} = useSearchFilters({ statusDefault: 'pending_review' })

const debouncedQuery = ref('')
let searchDebounceTimer: ReturnType<typeof setTimeout> | null = null

watch(searchQuery, (val) => {
  if (searchDebounceTimer) clearTimeout(searchDebounceTimer)
  const trimmed = val.trim()
  searchDebounceTimer = setTimeout(() => {
    currentPage.value = 1
    debouncedQuery.value = trimmed
  }, 300)
})

watch(
  [() => filters.dialect, () => filters.status, () => filters.theme, () => filters.createdBy],
  () => {
    currentPage.value = 1
  },
  { flush: 'sync' }
)

const statusCountLabel = computed(() =>
  filters.status === 'pending_review' ? '待審核詞條' : '符合條件詞條'
)

const pagination = reactive({
  total: 0,
  perPage: 10,
  totalPages: 0
})

const rejectModalOpen = ref(false)
const rejectReason = ref('')
const rejecting = ref(false)
const rejectTarget = ref<{ kind: 'entry' | 'revision'; id: string; headword: string; expectedUpdatedAt?: string; baseVersion?: number } | null>(null)
const processingRevisionId = ref<string | null>(null)
const revisionAction = ref<string | null>(null)

const cacheKey = computed(() => {
  const dialect = filters.dialect === ALL_FILTER_VALUE ? 'all' : filters.dialect
  const status = filters.status === ALL_FILTER_VALUE ? 'all' : filters.status
  const theme = filters.theme === ALL_FILTER_VALUE ? 'all' : filters.theme
  const createdBy = filters.createdBy || 'all'
  const q = debouncedQuery.value || 'none'
  const uid = user.value?.id || 'anon'
  return `review-live:${uid}:${currentPage.value}:${dialect}:${status}:${theme}:${createdBy}:${q}`
})

interface ReviewResponse {
  data: Entry[]
  total: number
  totalPages: number
}

interface RevisionReviewItem {
  id: string
  entryId: string
  baseVersion: number
  proposedData: Record<string, any>
  changedFields: string[]
  note?: string
  submittedBy: string
  submittedByName?: string
  submittedAt: string
  updatedAt: string
  stale: boolean
  entry: Entry
}

interface RevisionReviewResponse {
  data: RevisionReviewItem[]
  total: number
  page: number
  perPage: number
  totalPages: number
}

const { data: entries, pending: loading, refresh: refreshEntries, error } = useAsyncData<ReviewResponse>(
  'review',
  async () => {
    const query: Record<string, any> = {
      page: currentPage.value,
      perPage: pagination.perPage
    }

    if (debouncedQuery.value) {
      query.query = debouncedQuery.value
    }
    if (filters.dialect && filters.dialect !== ALL_FILTER_VALUE) {
      query.dialectName = filters.dialect
    }
    if (filters.status && filters.status !== ALL_FILTER_VALUE) {
      query.status = filters.status
    }
    if (filters.theme && filters.theme !== ALL_FILTER_VALUE) {
      query.themeIdL3 = Number(filters.theme)
    }
    if (filters.createdBy) {
      query.createdBy = filters.createdBy
    }

    return await $fetch('/api/reviews', { query })
  },
  {
    server: false,
    default: () => null as any,
    watch: [cacheKey],
    getCachedData: () => undefined,
    transform: (response) => {
      pagination.total = response.total
      pagination.totalPages = response.totalPages
      return response
    }
  }
)

const entryList = computed(() => entries.value?.data ?? [])
const revisions = ref<RevisionReviewItem[] | null>(null)
const revisionsLoading = ref(false)
const revisionsError = ref<any>(null)
const revisionPage = ref(1)
const revisionPagination = reactive({
  total: 0,
  perPage: 10,
  totalPages: 0
})
const revisionList = computed(() => revisions.value ?? [])
const activeError = computed(() => reviewTab.value === 'entries' ? error.value : revisionsError.value)
const activeErrorMessage = computed(() => {
  const err = activeError.value as any
  return err?.data?.message || err?.statusMessage || err?.message || ''
})
const activeLoading = computed(() =>
  reviewTab.value === 'entries'
    ? entries.value == null || loading.value
    : revisions.value == null || revisionsLoading.value
)
const activeEmpty = computed(() =>
  reviewTab.value === 'entries'
    ? entryList.value.length === 0
    : revisionList.value.length === 0
)
const activeTotal = computed(() =>
  reviewTab.value === 'entries' ? pagination.total : revisionPagination.total
)

function setReviewTab(tab: 'entries' | 'revisions') {
  reviewTab.value = tab
}

watch(entryList, (list) => {
  if (list.length === 0 && pagination.total > 0 && currentPage.value > 1 && !loading.value) {
    currentPage.value = 1
  }
})

watch(revisionList, (list) => {
  if (list.length === 0 && revisionPagination.total > 0 && revisionPage.value > 1 && !revisionsLoading.value) {
    revisionPage.value = 1
  }
})

function revisionProposedEntry(revision: RevisionReviewItem): Entry {
  return { ...revision.entry, ...revision.proposedData } as Entry
}

function formatReviewDate(dateString: string) {
  return new Date(dateString).toLocaleString('zh-HK', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit'
  })
}

async function refreshRevisions() {
  revisionsLoading.value = true
  revisionsError.value = null
  try {
    const query: Record<string, any> = {
      page: revisionPage.value,
      perPage: revisionPagination.perPage
    }
    if (debouncedQuery.value) query.query = debouncedQuery.value
    if (filters.dialect && filters.dialect !== ALL_FILTER_VALUE) query.dialectName = filters.dialect
    if (filters.theme && filters.theme !== ALL_FILTER_VALUE) query.themeIdL3 = Number(filters.theme)
    if (filters.createdBy) query.createdBy = filters.createdBy

    const response = await $fetch<RevisionReviewResponse>('/api/reviews/revisions', { query })
    revisions.value = response.data
    revisionPagination.total = response.total
    revisionPagination.perPage = response.perPage
    revisionPagination.totalPages = response.totalPages
  } catch (e: any) {
    revisionsError.value = e
  } finally {
    revisionsLoading.value = false
  }
}

function refreshActive() {
  if (reviewTab.value === 'entries') refreshEntries()
  else refreshRevisions()
}

watch(reviewTab, (tab) => {
  if (tab === 'revisions') {
    if (revisionPage.value !== 1) {
      revisionPage.value = 1
    } else {
      refreshRevisions()
    }
  } else {
    refreshEntries()
  }
})

watch(revisionPage, () => {
  if (reviewTab.value === 'revisions') refreshRevisions()
})

watch(
  [() => filters.dialect, () => filters.theme, () => filters.createdBy, debouncedQuery],
  () => {
    if (reviewTab.value !== 'revisions') return
    if (revisionPage.value !== 1) {
      revisionPage.value = 1
    } else {
      refreshRevisions()
    }
  }
)

function handleSearch() {
  if (searchDebounceTimer) {
    clearTimeout(searchDebounceTimer)
    searchDebounceTimer = null
  }
  const trimmed = searchQuery.value.trim()
  const willChangeKey = debouncedQuery.value !== trimmed || currentPage.value !== 1
  currentPage.value = 1
  debouncedQuery.value = trimmed
  if (!willChangeKey) {
    refreshActive()
  }
}

function resetStateForUser() {
  if (searchDebounceTimer) {
    clearTimeout(searchDebounceTimer)
    searchDebounceTimer = null
  }
  searchQuery.value = ''
  debouncedQuery.value = ''
  filters.dialect = ALL_FILTER_VALUE
  filters.status = 'pending_review'
  filters.theme = ALL_FILTER_VALUE
  filters.createdBy = ''
  currentPage.value = 1
  reviewTab.value = 'entries'
  revisionPage.value = 1
  revisions.value = null
  revisionPagination.total = 0
  rejectModalOpen.value = false
  rejectTarget.value = null
  rejectReason.value = ''
}

const { pageContext, setPageContext, clearPageContext, bindPageContext } = useAgentPageContext()
const agentPageContext = computed(() => ({
  route: '/review',
  filters: {
    query: searchQuery.value || undefined,
    dialect: filters.dialect !== ALL_FILTER_VALUE ? filters.dialect : undefined,
    status: filters.status !== ALL_FILTER_VALUE ? filters.status : undefined,
    theme: filters.theme !== ALL_FILTER_VALUE ? filters.theme : undefined,
    createdBy: filters.createdBy || undefined
  },
  totalCount: activeTotal.value,
  currentPage: reviewTab.value === 'entries' ? currentPage.value : revisionPage.value
}))
bindPageContext(agentPageContext)

const { pending: agentActions, dequeue: dequeueAgentAction } = useAgentActions()

function applyPendingAgentActions() {
  if (!route.path.startsWith('/review')) return

  while (true) {
    const agentAction = dequeueAgentAction(route.path)
    if (!agentAction) break

    switch (agentAction.kind) {
      case 'apply_filters':
        if (agentAction.filters?.clearAll) {
          resetStateForUser()
          filters.status = ALL_FILTER_VALUE
        } else {
          if (agentAction.filters?.query !== undefined) {
            searchQuery.value = agentAction.filters.query
            debouncedQuery.value = agentAction.filters.query.trim()
          }
          if (agentAction.filters?.dialect) filters.dialect = agentAction.filters.dialect
          if (agentAction.filters?.status) filters.status = agentAction.filters.status
          if (agentAction.filters?.theme) filters.theme = agentAction.filters.theme
          if (agentAction.filters?.createdBy) filters.createdBy = agentAction.filters.createdBy
          currentPage.value = 1
        }
        break

      case 'open_entry':
        if (agentAction.entryId) {
          searchQuery.value = agentAction.entryId
          debouncedQuery.value = agentAction.entryId.trim()
          currentPage.value = 1
        }
        break
    }
  }
}

watch([agentActions, () => route.path], () => {
  applyPendingAgentActions()
}, { deep: true, immediate: true })

let wasDeactivated = false
const lastUserId = ref(user.value?.id)

watch(() => user.value?.id, (newId, oldId) => {
  if (newId === oldId) return
  lastUserId.value = newId
  resetStateForUser()
  if (newId) {
    refreshRevisions()
    fetchContributors()
    refreshEntries()
  }
})

onMounted(() => {
  lastUserId.value = user.value?.id
  refreshRevisions()
  fetchContributors()
})

onActivated(() => {
  setPageContext(agentPageContext.value)
  applyPendingAgentActions()
  if (!wasDeactivated) return
  wasDeactivated = false
  if (lastUserId.value !== user.value?.id) {
    lastUserId.value = user.value?.id
    resetStateForUser()
    if (user.value?.id) {
      fetchContributors()
    }
  }
  refreshActive()
})

onDeactivated(() => {
  wasDeactivated = true
  if (pageContext.value?.route === '/review') {
    clearPageContext()
  }
})

onBeforeUnmount(() => {
  if (searchDebounceTimer) {
    clearTimeout(searchDebounceTimer)
    searchDebounceTimer = null
  }
})

async function handleApprove(id: string) {
  processing.value = id
  action.value = 'approve'
  try {
    await $fetch(`/api/reviews/${id}/approve`, {
      method: 'POST'
    })
    toast.add({
      title: '已通過審核',
      color: 'success'
    })
    await refreshEntries()
  } catch (err: any) {
    const errorMessage = err?.data?.message || err?.message || '審核操作失敗'
    toast.add({
      title: '審核操作失敗',
      description: errorMessage,
      color: 'error'
    })
    await refreshEntries()
  } finally {
    processing.value = null
    action.value = null
  }
}

function showRejectModal(entry: Entry) {
  rejectTarget.value = {
    kind: 'entry',
    id: entry.id,
    baseVersion: entry.version,
    headword: entry.headword?.display || entry.text || ''
  }
  rejectReason.value = ''
  rejectModalOpen.value = true
}

function closeRejectModal() {
  rejectModalOpen.value = false
  rejectTarget.value = null
}

function showRejectRevisionModal(revision: RevisionReviewItem) {
  rejectTarget.value = {
    kind: 'revision',
    id: revision.id,
    headword: revisionProposedEntry(revision).headword?.display || '',
    expectedUpdatedAt: revision.updatedAt
  }
  rejectReason.value = ''
  rejectModalOpen.value = true
}

async function handleApproveRevision(revision: RevisionReviewItem) {
  processingRevisionId.value = revision.id
  revisionAction.value = 'approve'
  try {
    await $fetch(`/api/reviews/revisions/${revision.id}/approve`, {
      method: 'POST',
      body: {
        expectedUpdatedAt: revision.updatedAt
      }
    })
    await Promise.all([refreshRevisions(), refreshEntries()])
  } catch (error: any) {
    console.error('Failed to approve revision:', error)
    toast.add({ title: error?.data?.message || error?.message || '審核操作失敗', color: 'error' })
    await Promise.all([refreshRevisions(), refreshEntries()])
  } finally {
    processingRevisionId.value = null
    revisionAction.value = null
  }
}

async function handleReject() {
  if (!rejectTarget.value || !rejectReason.value.trim()) return

  const target = rejectTarget.value
  rejecting.value = true
  try {
    const endpoint = target.kind === 'revision'
      ? `/api/reviews/revisions/${target.id}/reject`
      : `/api/reviews/${target.id}/reject`
    await $fetch(endpoint, {
      method: 'POST',
      body: {
        reason: rejectReason.value,
        baseVersion: target.baseVersion,
        ...(target.expectedUpdatedAt ? { expectedUpdatedAt: target.expectedUpdatedAt } : {})
      }
    })
    rejectModalOpen.value = false
    if (target.kind === 'revision') {
      await Promise.all([refreshRevisions(), refreshEntries()])
    } else {
      await refreshEntries()
    }
    rejectTarget.value = null
    toast.add({ title: target.kind === 'revision' ? '已拒絕修訂' : '已拒絕詞條', color: 'success' })
  } catch (error: any) {
    console.error('Failed to reject:', error)
    const errorMessage = error?.data?.message || error?.message || '審核操作失敗'
    toast.add({ title: errorMessage, color: 'error' })
    if (target.kind === 'revision') await refreshRevisions()
    else await refreshEntries()
  } finally {
    rejecting.value = false
  }
}
</script>

<style scoped>
.review-dict-card {
  animation: fadeIn 0.3s ease-in;
}

@keyframes fadeIn {
  from {
    opacity: 0;
    transform: translateY(10px);
  }
  to {
    opacity: 1;
    transform: translateY(0);
  }
}
</style>
