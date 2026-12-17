<template>
  <div>
    <!-- Page header -->
    <div class="mb-4">
      <div class="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
        <div>
          <h1 class="jc-serif text-2xl font-bold text-gray-900 dark:text-white flex items-center gap-3">
            <div class="w-10 h-10 aspect-square flex items-center justify-center bg-[var(--jc-accent-soft-strong)] border border-[var(--jc-accent)]">
              <UIcon name="i-heroicons-clock" class="w-6 h-6 text-[var(--jc-accent)]" />
            </div>
            編輯歷史
          </h1>
          <p class="mt-1 text-sm text-gray-500 dark:text-gray-400">
            共 <span class="font-semibold text-gray-700 dark:text-gray-300">{{ historyTotal }}</span> 條記錄
          </p>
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
      :show-status-filter="false"
      :all-filter-value="ALL_FILTER_VALUE"
      :extra-filter-count="filterAction ? 1 : 0"
      @search="handleSearch"
    >
      <template #extra-filters>
        <USelectMenu
          v-model="filterAction"
          :items="actionOptions"
          value-key="value"
          placeholder="操作類型"
          size="sm"
          class="w-full sm:w-28"
        />
      </template>
    </SharedSearchFilterBar>

    <!-- Loading state -->
    <div v-if="loading" class="flex-1 flex flex-col items-center justify-center py-12">
      <div class="relative">
        <div class="w-12 h-12 border-4 border-gray-200 dark:border-gray-700 rounded-full"></div>
        <div class="w-12 h-12 border-4 border-primary border-t-transparent rounded-full animate-spin absolute top-0 left-0"></div>
      </div>
      <p class="mt-4 text-gray-500 dark:text-gray-400">加載中...</p>
    </div>

    <!-- Error state -->
    <UAlert
      v-else-if="historyError"
      color="error"
      variant="soft"
      icon="i-heroicons-exclamation-triangle"
      title="載入編輯歷史失敗"
      :description="historyError"
      class="my-6"
    />

    <!-- Empty state -->
    <div v-else-if="historyList.length === 0" class="text-center py-12">
      <UIcon name="i-heroicons-clock" class="w-16 h-16 mx-auto text-gray-400" />
      <h3 class="mt-4 text-lg font-medium text-gray-900 dark:text-white">暫無歷史記錄</h3>
    </div>

    <!-- History timeline -->
    <div v-else class="space-y-3">
      <UCard
        v-for="history in historyList"
        :key="history.id"
        class="jc-card cursor-pointer transition-transform hover:-translate-x-0.5 hover:-translate-y-0.5"
        @click="showDiff(history)"
      >
        <div class="flex items-center justify-between gap-4">
          <!-- Left: Action Badge + Entry Info -->
          <div class="flex items-center gap-3 min-w-0 flex-1">
            <UBadge
              :color="getActionColor(history.action)"
              variant="subtle"
              size="lg"
            >
              {{ getActionLabel(history.action) }}
            </UBadge>

            <div class="min-w-0 flex-1">
              <div class="flex items-center gap-2 flex-wrap">
                <span class="jc-headword-rare-font text-sm font-medium text-gray-700 dark:text-gray-300 truncate">
                  {{ getEntryDisplay(history) }}
                </span>
                <UBadge
                  v-if="history.isReverted"
                  color="neutral"
                  variant="subtle"
                  size="xs"
                >
                  已撤銷
                </UBadge>
              </div>
              <div class="mt-0.5 flex items-center gap-2 text-xs text-gray-500 dark:text-gray-400">
                <span v-if="history.user">{{ history.user.displayName || history.user.username }}</span>
                <span v-if="history.user">·</span>
                <span>{{ formatDate(history.createdAt) }}</span>
              </div>
            </div>
          </div>

          <!-- Right: Changed Fields + Arrow -->
          <div class="flex items-center gap-3 flex-shrink-0">
            <div v-if="getChangedFieldsFor(history.id).length > 0" class="hidden sm:flex items-center gap-1">
              <UBadge
                v-for="field in getChangedFieldsFor(history.id).slice(0, 3)"
                :key="field"
                color="neutral"
                variant="subtle"
                size="xs"
              >
                {{ field }}
              </UBadge>
              <span v-if="getChangedFieldsFor(history.id).length > 3" class="text-xs text-gray-400">
                +{{ getChangedFieldsFor(history.id).length - 3 }}
              </span>
            </div>
            <UIcon name="i-heroicons-chevron-right" class="w-5 h-5 text-gray-400" />
          </div>
        </div>

        <!-- Mobile: Changed Fields on second line -->
        <div v-if="getChangedFieldsFor(history.id).length > 0" class="sm:hidden mt-2 pt-2 border-t border-gray-100 dark:border-gray-700">
          <span class="text-xs text-gray-500 dark:text-gray-400">修改字段: </span>
          <UBadge
            v-for="field in getChangedFieldsFor(history.id).slice(0, 3)"
            :key="field"
            color="neutral"
            variant="subtle"
            size="xs"
            class="mr-1"
          >
            {{ field }}
          </UBadge>
          <span v-if="getChangedFieldsFor(history.id).length > 3" class="text-xs text-gray-400">
            +{{ getChangedFieldsFor(history.id).length - 3 }}
          </span>
        </div>
      </UCard>

      <!-- Pagination -->
      <div class="flex justify-center mt-6">
        <UPagination
          v-model:page="currentPage"
          :total="historyTotal"
          :items-per-page="pagination.perPage"
        />
      </div>
    </div>

    <!-- Diff Modal -->
    <UModal
      v-model:open="diffModalOpen"
      title="修改詳情"
      description="查看此筆編輯歷史的變更字段、修改前內容和修改後內容。"
    >
      <template #content>
        <UCard class="jc-modal-card w-full max-w-3xl max-h-[90vh] overflow-y-auto rounded-none [&>*]:rounded-none">
          <template #header>
            <div class="flex items-center justify-between">
              <h3 class="text-lg font-semibold">修改詳情</h3>
              <div class="flex items-center gap-2">
                <UBadge
                  v-if="selectedHistory"
                  :color="getActionColor(selectedHistory.action)"
                  variant="subtle"
                  class="rounded-none"
                >
                  {{ getActionLabel(selectedHistory.action) }}
                </UBadge>
                <UButton
                  color="neutral"
                  variant="ghost"
                  icon="i-heroicons-x-mark"
                  size="sm"
                  aria-label="關閉"
                  class="rounded-none"
                  @click="closeDiffModal"
                />
              </div>
            </div>
          </template>

          <div v-if="selectedHistory" class="space-y-4">
            <!-- Meta info -->
            <div class="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-gray-600 dark:text-gray-400 pb-3 border-b border-gray-200 dark:border-gray-700">
              <span>
                <span class="font-medium">詞條:</span>
                <span class="jc-headword-rare-font">{{ getEntryDisplay(selectedHistory) }}</span>
              </span>
              <span v-if="selectedHistory.user">
                <span class="font-medium">操作者:</span>
                {{ selectedHistory.user.displayName || selectedHistory.user.username }}
              </span>
              <span>
                <span class="font-medium">時間:</span>
                {{ formatDate(selectedHistory.createdAt) }}
              </span>
            </div>

            <!-- Changed fields summary -->
            <div v-if="actualChangedFields.length > 0">
              <h4 class="text-sm font-medium text-gray-700 dark:text-gray-300 mb-2">變更字段</h4>
              <div class="flex flex-wrap gap-1">
                <UBadge
                  v-for="field in actualChangedFields"
                  :key="field"
                  color="primary"
                  variant="subtle"
                  size="xs"
                  class="rounded-none"
                >
                  {{ field }}
                </UBadge>
              </div>
            </div>

            <!-- Diff view toggle -->
            <div class="flex items-center gap-2 mb-3">
              <div class="inline-flex shadow-[var(--jc-shadow-hard)] border border-gray-200 dark:border-gray-700 overflow-hidden">
                <UButton
                  :color="diffViewMode === 'unified' ? 'primary' : 'neutral'"
                  :variant="diffViewMode === 'unified' ? 'solid' : 'ghost'"
                  size="xs"
                  class="rounded-none [&>*]:rounded-none"
                  @click="setDiffViewMode('unified')"
                >
                  差異視圖
                </UButton>
                <UButton
                  :color="diffViewMode === 'split' ? 'primary' : 'neutral'"
                  :variant="diffViewMode === 'split' ? 'solid' : 'ghost'"
                  size="xs"
                  class="rounded-none border-l border-gray-200 dark:border-gray-700 [&>*]:rounded-none"
                  @click="setDiffViewMode('split')"
                >
                  對比視圖
                </UButton>
              </div>
            </div>

            <!-- Unified diff view (only show changes) -->
            <div v-if="diffViewMode === 'unified'" class="diff-container">
              <div v-if="diffChanges.length === 0" class="p-4 text-center text-gray-500 text-sm">
                無變化
              </div>
              <div v-else class="max-h-96 overflow-auto border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-900">
                <table class="w-full text-xs min-w-[16rem]">
                  <thead class="bg-gray-50 dark:bg-gray-800 sticky top-0">
                    <tr>
                      <th class="px-3 py-2 text-left font-medium text-gray-600 dark:text-gray-400 w-1/4 sm:w-1/3">字段</th>
                      <th class="px-3 py-2 text-left font-medium text-gray-600 dark:text-gray-400 w-1/4 sm:w-1/3">原值</th>
                      <th class="px-3 py-2 text-left font-medium text-gray-600 dark:text-gray-400 w-1/4 sm:w-1/3">新值</th>
                    </tr>
                  </thead>
                  <tbody class="divide-y divide-gray-200 dark:divide-gray-700">
                    <tr
                      v-for="(change, index) in diffChanges"
                      :key="index"
                      :class="{
                        'bg-green-50 dark:bg-green-900/20': change.type === 'added',
                        'bg-red-50 dark:bg-red-900/20': change.type === 'removed',
                        'bg-yellow-50 dark:bg-yellow-900/20': change.type === 'modified'
                      }"
                    >
                      <td class="px-3 py-2 font-mono text-gray-700 dark:text-gray-300">
                        <span class="inline-flex items-center gap-1">
                          <UIcon
                            v-if="change.type === 'added'"
                            name="i-heroicons-plus"
                            class="w-3 h-3 text-green-500"
                          />
                          <UIcon
                            v-else-if="change.type === 'removed'"
                            name="i-heroicons-minus"
                            class="w-3 h-3 text-red-500"
                          />
                          <UIcon
                            v-else
                            name="i-heroicons-arrow-path"
                            class="w-3 h-3 text-yellow-500"
                          />
                          {{ change.path }}
                        </span>
                      </td>
                      <td class="px-3 py-2 font-mono text-red-600 dark:text-red-400">
                        <span v-if="change.type === 'added'" class="text-gray-400">-</span>
                        <pre v-else class="whitespace-pre-wrap break-words">{{ formatValue(change.oldValue) }}</pre>
                      </td>
                      <td class="px-3 py-2 font-mono text-green-600 dark:text-green-400">
                        <span v-if="change.type === 'removed'" class="text-gray-400">-</span>
                        <pre v-else class="whitespace-pre-wrap break-words">{{ formatValue(change.newValue) }}</pre>
                      </td>
                    </tr>
                  </tbody>
                </table>
              </div>
            </div>

            <!-- Split comparison view -->
            <div v-else class="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div>
                <h4 class="text-sm font-medium text-red-600 dark:text-red-400 mb-2 flex items-center gap-1">
                  <UIcon name="i-heroicons-minus-circle" class="w-4 h-4" />
                  修改前
                </h4>
                <div class="bg-red-50 dark:bg-red-900/20 p-3 border border-red-200 dark:border-red-800 overflow-hidden">
                  <pre class="text-xs text-gray-700 dark:text-gray-300 whitespace-pre-wrap break-words overflow-x-auto max-h-64">{{ formatSnapshot(selectedHistory.beforeSnapshot) }}</pre>
                </div>
              </div>

              <div>
                <h4 class="text-sm font-medium text-green-600 dark:text-green-400 mb-2 flex items-center gap-1">
                  <UIcon name="i-heroicons-plus-circle" class="w-4 h-4" />
                  修改後
                </h4>
                <div class="bg-green-50 dark:bg-green-900/20 p-3 border border-green-200 dark:border-green-800 overflow-hidden">
                  <pre class="text-xs text-gray-700 dark:text-gray-300 whitespace-pre-wrap break-words overflow-x-auto max-h-64">{{ formatSnapshot(selectedHistory.afterSnapshot) }}</pre>
                </div>
              </div>
            </div>

            <!-- Reverted notice -->
            <div v-if="selectedHistory.isReverted" class="p-3 bg-gray-100 dark:bg-gray-800 border border-gray-200 dark:border-gray-700">
              <div class="flex items-center gap-2 text-gray-600 dark:text-gray-400">
                <UIcon name="i-heroicons-arrow-uturn-left" class="w-4 h-4" />
                <span class="text-sm">此更改已於 {{ selectedHistory.revertedAt ? formatDate(selectedHistory.revertedAt) : '未知時間' }} 被撤銷</span>
              </div>
            </div>
          </div>

          <template #footer>
            <div class="flex flex-col sm:flex-row justify-between items-stretch sm:items-center gap-2">
              <div>
                <UButton
                  v-if="canRevertSelectedHistory"
                  color="warning"
                  variant="soft"
                  icon="i-heroicons-arrow-uturn-left"
                  size="sm"
                  :loading="reverting"
                  :disabled="reverting"
                  class="rounded-none [&>*]:rounded-none"
                  @click="showRevertConfirm"
                >
                  撤銷此更改
                </UButton>
              </div>
              <UButton color="neutral" class="rounded-none [&>*]:rounded-none" @click="closeDiffModal">
                關閉
              </UButton>
            </div>
          </template>
        </UCard>
      </template>
    </UModal>

    <!-- Revert Confirmation Modal -->
    <UModal
      v-model:open="revertConfirmOpen"
      class="max-w-md"
      title="確認撤銷"
      description="確認是否撤銷此更改並將詞條恢復到修改前的狀態。"
    >
      <template #content>
        <UCard class="jc-modal-card w-full rounded-none [&>*]:rounded-none">
          <template #header>
            <div class="flex items-center gap-2 text-warning">
              <UIcon name="i-heroicons-exclamation-triangle" class="w-5 h-5" />
              <h3 class="text-lg font-semibold">確認撤銷</h3>
            </div>
          </template>

          <p class="text-gray-600 dark:text-gray-400">
            確定要撤銷此更改嗎？詞條將恢復到修改前的狀態。此操作無法復原。
          </p>

          <template #footer>
            <div class="flex flex-col sm:flex-row justify-end gap-2">
              <UButton color="neutral" variant="ghost" class="rounded-none [&>*]:rounded-none" @click="closeRevertConfirm">
                取消
              </UButton>
              <UButton
                color="warning"
                :loading="reverting"
                class="rounded-none [&>*]:rounded-none"
                @click="confirmRevert"
              >
                確認撤銷
              </UButton>
            </div>
          </template>
        </UCard>
      </template>
    </UModal>
  </div>
</template>

<script setup lang="ts">
import type { EditHistory, PaginatedResponse } from '~/types'
import { clearCacheByKey } from '~/composables/useDataCache'
import { useSearchFilters } from '~/composables/useSearchFilters'
import { useAgentActions } from '~/composables/useAgentActions'
import { useAgentPageContext } from '~/composables/useAgentPageContext'

definePageMeta({
  layout: 'default',
  middleware: ['auth'],
  name: 'histories-index'
})

const toast = useToast()
const route = useRoute()
const requestFetch = useRequestFetch()
const { user, isReviewer, isAdmin } = useAuth()

const currentPage = ref(1)
const filterAction = ref<string | undefined>(undefined)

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
} = useSearchFilters({ includeStatusFilter: false, userFilterAllLabel: '全部歷史' })

const initialEntryId = typeof route.query.entryId === 'string' ? route.query.entryId.trim() : ''
searchQuery.value = initialEntryId
const debouncedQuery = ref(initialEntryId)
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
  [filterAction, () => filters.dialect, () => filters.theme, () => filters.createdBy],
  () => {
    currentPage.value = 1
  },
  { flush: 'sync' }
)

const pagination = reactive({
  total: 0,
  perPage: 20,
  totalPages: 0
})

const cacheKey = computed(() => {
  const q = debouncedQuery.value || 'all'
  const action = filterAction.value || 'all'
  const createdBy = filters.createdBy || 'all'
  const dialect = filters.dialect === ALL_FILTER_VALUE ? 'all' : filters.dialect
  const theme = filters.theme === ALL_FILTER_VALUE ? 'all' : filters.theme
  const uid = user.value?.id || 'anon'
  return `histories:${uid}:${currentPage.value}:${q}:${action}:${createdBy}:${dialect}:${theme}`
})

const { data: historyResponse, pending: loading, error, refresh: refreshHistories } = useAsyncData<PaginatedResponse<EditHistory>>(
  'histories',
  async () => {
    const query: Record<string, any> = {
      page: currentPage.value,
      perPage: pagination.perPage
    }

    if (debouncedQuery.value) {
      query.query = debouncedQuery.value
    }

    if (filterAction.value) {
      query.action = filterAction.value
    }

    if (filters.createdBy) {
      query.userId = filters.createdBy
    }

    if (filters.dialect && filters.dialect !== ALL_FILTER_VALUE) {
      query.dialectName = filters.dialect
    }

    if (filters.theme && filters.theme !== ALL_FILTER_VALUE) {
      query.themeIdL3 = Number(filters.theme)
    }

    return await requestFetch<PaginatedResponse<EditHistory>>('/api/histories', {
      query
    })
  },
  {
    watch: [cacheKey],
    default: () => ({
      data: [],
      total: 0,
      page: 1,
      perPage: pagination.perPage,
      totalPages: 0
    })
  }
)

const historyList = computed(() => historyResponse.value?.data ?? [])
const historyTotal = computed(() => historyResponse.value?.total ?? 0)
const historyError = computed(() => {
  const data = error.value?.data as { message?: string } | undefined
  return data?.message || error.value?.message || null
})

const diffModalOpen = ref(false)
const selectedHistory = ref<EditHistory | null>(null)
const reverting = ref(false)
const revertConfirmOpen = ref(false)
const diffViewMode = ref<'unified' | 'split'>('unified')

interface DiffChange {
  path: string
  type: 'added' | 'removed' | 'modified'
  oldValue?: any
  newValue?: any
}

function computeDiff(before: any, after: any, path = ''): DiffChange[] {
  const changes: DiffChange[] = []

  if (before === null || before === undefined) {
    if (after !== null && after !== undefined) {
      changes.push({ path: path || 'root', type: 'added', newValue: after })
    }
    return changes
  }
  if (after === null || after === undefined) {
    changes.push({ path: path || 'root', type: 'removed', oldValue: before })
    return changes
  }

  if (typeof before !== 'object' || typeof after !== 'object') {
    if (before !== after) {
      changes.push({ path: path || 'root', type: 'modified', oldValue: before, newValue: after })
    }
    return changes
  }

  if (Array.isArray(before) && Array.isArray(after)) {
    const maxLen = Math.max(before.length, after.length)
    for (let i = 0; i < maxLen; i++) {
      const itemPath = `${path}[${i}]`
      if (i >= before.length) {
        changes.push({ path: itemPath, type: 'added', newValue: after[i] })
      } else if (i >= after.length) {
        changes.push({ path: itemPath, type: 'removed', oldValue: before[i] })
      } else {
        changes.push(...computeDiff(before[i], after[i], itemPath))
      }
    }
    return changes
  }

  const allKeys = new Set([...Object.keys(before), ...Object.keys(after)])
  for (const key of allKeys) {
    const keyPath = path ? `${path}.${key}` : key
    if (!(key in before)) {
      changes.push({ path: keyPath, type: 'added', newValue: after[key] })
    } else if (!(key in after)) {
      changes.push({ path: keyPath, type: 'removed', oldValue: before[key] })
    } else {
      changes.push(...computeDiff(before[key], after[key], keyPath))
    }
  }

  return changes
}

const diffChanges = computed<DiffChange[]>(() => {
  if (!selectedHistory.value) return []

  const before = filterSnapshot(selectedHistory.value.beforeSnapshot)
  const after = filterSnapshot(selectedHistory.value.afterSnapshot)

  if (selectedHistory.value.action === 'create') {
    return Object.entries(after).map(([key, value]) => ({
      path: key,
      type: 'added' as const,
      newValue: value
    }))
  }

  if (selectedHistory.value.action === 'delete') {
    return Object.entries(before).map(([key, value]) => ({
      path: key,
      type: 'removed' as const,
      oldValue: value
    }))
  }

  return computeDiff(before, after)
})

function extractChangedFields(changes: DiffChange[]): string[] {
  const fields = new Set<string>()
  for (const change of changes) {
    const topLevelField = change.path.split(/[.\[]/)[0]
    if (topLevelField) {
      fields.add(topLevelField)
    }
  }
  return Array.from(fields)
}

const actualChangedFields = computed<string[]>(() => {
  return extractChangedFields(diffChanges.value)
})

function getActualChangedFields(history: EditHistory): string[] {
  const before = filterSnapshot(history.beforeSnapshot)
  const after = filterSnapshot(history.afterSnapshot)

  let changes: DiffChange[]

  if (history.action === 'create') {
    changes = Object.entries(after).map(([key, value]) => ({
      path: key,
      type: 'added' as const,
      newValue: value
    }))
  } else if (history.action === 'delete') {
    changes = Object.entries(before).map(([key, value]) => ({
      path: key,
      type: 'removed' as const,
      oldValue: value
    }))
  } else {
    changes = computeDiff(before, after)
  }

  return extractChangedFields(changes)
}

const changedFieldsById = computed(() => {
  const map = new Map<string, string[]>()
  for (const h of historyList.value) {
    map.set(h.id, getActualChangedFields(h))
  }
  return map
})

function getChangedFieldsFor(historyId: string): string[] {
  return changedFieldsById.value.get(historyId) ?? []
}

function filterSnapshot(snapshot: Record<string, unknown> | null | undefined): Record<string, unknown> {
  if (!snapshot) return {}
  return Object.fromEntries(
    Object.entries(snapshot).filter(([key]) =>
      !key.startsWith('_') && key !== '__v' && key !== 'password'
    )
  )
}

function formatValue(value: any): string {
  if (value === null) return 'null'
  if (value === undefined) return 'undefined'
  if (typeof value === 'object') {
    return JSON.stringify(value, null, 2)
  }
  return String(value)
}

const actionOptions = [
  { label: '全部', value: undefined },
  { label: '已建立', value: 'create' },
  { label: '已更新', value: 'update' },
  { label: '已刪除', value: 'delete' },
  { label: '已變更狀態', value: 'status_change' }
]

const canRevertSelectedHistory = computed(() => {
  const h = selectedHistory.value
  const currentUser = user.value
  if (!h || h.isReverted || !currentUser) return false
  if (h.entryId.startsWith('faanjyut:')) return false

  const beforeSource = (h.beforeSnapshot as { sourceBook?: string } | undefined)?.sourceBook
  const afterSource = (h.afterSnapshot as { sourceBook?: string } | undefined)?.sourceBook
  if (beforeSource === 'faanjyut' || afterSource === 'faanjyut') return false

  if (isAdmin.value) return true
  if (h.entryStatus === 'approved' && (h.action === 'create' || !isReviewer.value)) return false
  if (isReviewer.value) return h.action !== 'delete'

  if (h.userId !== currentUser.id || h.action !== 'update') return false
  const beforeStatus = (h.beforeSnapshot as { status?: string } | undefined)?.status
  const afterStatus = (h.afterSnapshot as { status?: string } | undefined)?.status
  const allowedStatus = (s?: string) => !s || s === 'draft' || s === 'rejected'
  return allowedStatus(beforeStatus) && allowedStatus(afterStatus)
})

function showDiff(history: EditHistory) {
  selectedHistory.value = history
  diffModalOpen.value = true
}

function closeDiffModal() {
  diffModalOpen.value = false
}

function setDiffViewMode(mode: 'unified' | 'split') {
  diffViewMode.value = mode
}

function showRevertConfirm() {
  revertConfirmOpen.value = true
}

function closeRevertConfirm() {
  revertConfirmOpen.value = false
}

async function confirmRevert() {
  if (!selectedHistory.value) return

  reverting.value = true
  try {
    await $fetch(`/api/histories/${selectedHistory.value.id}/revert`, {
      method: 'POST'
    })

    toast.add({
      title: '撤銷成功',
      description: '已成功撤銷該更改',
      color: 'success'
    })

    revertConfirmOpen.value = false
    diffModalOpen.value = false
    selectedHistory.value = null
    clearCacheByKey('histories')
    await refreshHistories()
  } catch (err: any) {
    const message = err?.data?.message || err?.message || '撤銷失敗'
    toast.add({
      title: '撤銷失敗',
      description: message,
      color: 'error'
    })
  } finally {
    reverting.value = false
  }
}

function resolveDisplaySnapshot(history: EditHistory): Record<string, unknown> | undefined {
  if (history.action === 'delete') return history.beforeSnapshot
  if (history.afterSnapshot && Object.keys(history.afterSnapshot).length > 0) {
    return history.afterSnapshot
  }
  return history.beforeSnapshot
}

function getEntryDisplay(history: EditHistory): string {
  const snapshot = resolveDisplaySnapshot(history)
  if (snapshot) {
    const headword = snapshot.headword as { display?: string } | undefined
    if (headword?.display) {
      return headword.display
    }
    const text = snapshot.text as string | undefined
    if (text) {
      return text
    }
  }
  return `ID: ${history.entryId.slice(-8)}`
}

function formatSnapshot(snapshot: Record<string, unknown> | null | undefined): string {
  const filtered = filterSnapshot(snapshot)
  if (Object.keys(filtered).length === 0) {
    return '(無數據)'
  }
  return JSON.stringify(filtered, null, 2)
}

function handleSearch() {
  if (searchDebounceTimer) {
    clearTimeout(searchDebounceTimer)
    searchDebounceTimer = null
  }
  const trimmed = searchQuery.value.trim()
  const willChangeKey = debouncedQuery.value !== trimmed || currentPage.value !== 1
  currentPage.value = 1
  debouncedQuery.value = trimmed
  clearCacheByKey('histories')
  if (!willChangeKey) {
    refreshHistories()
  }
}

function syncEntryIdQuery(entryIdParam: unknown) {
  const next = typeof entryIdParam === 'string' ? entryIdParam.trim() : ''
  if (next && next !== debouncedQuery.value) {
    searchQuery.value = next
    debouncedQuery.value = next
    currentPage.value = 1
  }
}

function resetStateForUser() {
  if (searchDebounceTimer) {
    clearTimeout(searchDebounceTimer)
    searchDebounceTimer = null
  }
  searchQuery.value = ''
  debouncedQuery.value = ''
  filterAction.value = undefined
  filters.dialect = ALL_FILTER_VALUE
  filters.theme = ALL_FILTER_VALUE
  filters.createdBy = ''
  currentPage.value = 1
  diffModalOpen.value = false
  revertConfirmOpen.value = false
  selectedHistory.value = null
}

const { pageContext, setPageContext, clearPageContext, bindPageContext } = useAgentPageContext()
const agentPageContext = computed(() => ({
  route: '/histories',
  filters: {
    query: searchQuery.value || undefined,
    dialect: filters.dialect !== ALL_FILTER_VALUE ? filters.dialect : undefined,
    theme: filters.theme !== ALL_FILTER_VALUE ? filters.theme : undefined,
    createdBy: filters.createdBy || undefined
  },
  totalCount: historyTotal.value,
  currentPage: currentPage.value
}))
bindPageContext(agentPageContext)

const { pending: agentActions, dequeue: dequeueAgentAction } = useAgentActions()

function applyPendingAgentActions() {
  if (!route.path.startsWith('/histories')) return

  while (true) {
    const agentAction = dequeueAgentAction(route.path)
    if (!agentAction) break

    switch (agentAction.kind) {
      case 'apply_filters':
        if (agentAction.filters?.clearAll) {
          resetStateForUser()
        } else {
          if (agentAction.filters?.query !== undefined) {
            searchQuery.value = agentAction.filters.query
            debouncedQuery.value = agentAction.filters.query.trim()
          }
          if (agentAction.filters?.dialect) filters.dialect = agentAction.filters.dialect
          if (agentAction.filters?.theme) filters.theme = agentAction.filters.theme
          if (agentAction.filters?.createdBy) filters.createdBy = agentAction.filters.createdBy
          filterAction.value = undefined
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

watch(() => route.query.entryId, (val) => {
  syncEntryIdQuery(val)
})

let wasDeactivated = false
const lastUserId = ref(user.value?.id)

watch(() => user.value?.id, (newId, oldId) => {
  if (newId === oldId) return
  lastUserId.value = newId
  resetStateForUser()
  clearCacheByKey('histories')
  if (newId) {
    fetchContributors()
    refreshHistories()
  }
})

onMounted(() => {
  lastUserId.value = user.value?.id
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
  syncEntryIdQuery(route.query.entryId)
  refreshHistories()
})

onDeactivated(() => {
  wasDeactivated = true
  if (pageContext.value?.route === '/histories') {
    clearPageContext()
  }
})

onBeforeUnmount(() => {
  if (searchDebounceTimer) {
    clearTimeout(searchDebounceTimer)
    searchDebounceTimer = null
  }
})

function getActionColor(action: string): 'success' | 'info' | 'error' | 'warning' | 'neutral' {
  const colors: Record<string, 'success' | 'info' | 'error' | 'warning' | 'neutral'> = {
    create: 'success',
    update: 'info',
    delete: 'error',
    status_change: 'warning'
  }
  return colors[action] || 'neutral'
}

function getActionLabel(action: string) {
  const labels: Record<string, string> = {
    create: '已建立',
    update: '已更新',
    delete: '已刪除',
    status_change: '已變更狀態'
  }
  return labels[action] || action
}

function formatDate(dateString: string) {
  return new Date(dateString).toLocaleString('zh-HK', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit'
  })
}
</script>

<style scoped>
.diff-container {
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
}

.diff-container pre {
  margin: 0;
  white-space: pre-wrap;
  word-break: break-word;
}
</style>
