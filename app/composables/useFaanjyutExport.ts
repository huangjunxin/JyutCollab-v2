import type { FaanJyutExportBatchSummary, FaanJyutExportOptions } from '~/types/faanjyut'
import type { PaginatedResponse } from '~/types'
import { extractFaanJyutError } from '~/utils/faanjyutFormat'

export function useFaanjyutExport() {
  const batches = ref<FaanJyutExportBatchSummary[]>([])
  const total = ref(0)
  const page = ref(1)
  const perPage = ref(20)
  const totalPages = ref(1)
  const loading = ref(false)
  const errorMessage = ref<string | null>(null)

  const pendingExportId = ref<string | null>(null)
  const polling = ref(false)
  const trackedBatch = ref<FaanJyutExportBatchSummary | null>(null)
  let pollTimer: ReturnType<typeof setTimeout> | null = null
  let pollGeneration = 0
  let pollController: AbortController | null = null
  let requestSeq = 0
  let controller: AbortController | null = null
  const POLL_INTERVAL_MS = 2500

  async function createExport(options: FaanJyutExportOptions): Promise<FaanJyutExportBatchSummary> {
    errorMessage.value = null
    const response = await $fetch<{ success: boolean; data: FaanJyutExportBatchSummary }>(
      '/api/faanjyut/export',
      { method: 'POST', body: options },
    )
    return response.data
  }

  async function fetchBatches(options: { page?: number; perPage?: number } = {}): Promise<boolean> {
    controller?.abort()
    const seq = ++requestSeq
    const localController =
      typeof AbortController !== 'undefined' ? new AbortController() : null
    controller = localController
    loading.value = true
    errorMessage.value = null
    try {
      const params = new URLSearchParams()
      params.set('page', String(options.page ?? page.value))
      params.set('perPage', String(options.perPage ?? perPage.value))
      const response = await $fetch<PaginatedResponse<FaanJyutExportBatchSummary>>(
        `/api/faanjyut/export-batches?${params.toString()}`,
        {
          ...(localController ? { signal: localController.signal } : {}),
        },
      )
      if (seq !== requestSeq) return false
      batches.value = response.data
      total.value = response.total
      page.value = response.page
      perPage.value = response.perPage
      totalPages.value = response.totalPages
      return true
    } catch (error: any) {
      const aborted =
        error?.name === 'AbortError' || localController?.signal.aborted
      if (!aborted && seq === requestSeq) {
        errorMessage.value = extractFaanJyutError(error, '獲取導出歷史失敗')
      }
      return false
    } finally {
      if (seq === requestSeq) {
        loading.value = false
        if (controller === localController) controller = null
      }
    }
  }

  function scheduleNextPoll(gen: number) {
    if (pollTimer) {
      clearTimeout(pollTimer)
      pollTimer = null
    }
    if (!polling.value || gen !== pollGeneration) return
    pollTimer = setTimeout(async () => {
      pollTimer = null
      const id = pendingExportId.value
      if (!id || gen !== pollGeneration) return
      const request = new AbortController()
      pollController = request
      try {
        const { data } = await $fetch<{ success: boolean; data: FaanJyutExportBatchSummary }>(
          `/api/faanjyut/export-batches/${encodeURIComponent(id)}`,
          { signal: request.signal },
        )
        if (gen !== pollGeneration) return
        trackedBatch.value = data
        if (batches.value.some(batch => batch.id === id)) {
          batches.value = batches.value.map(batch => batch.id === id ? data : batch)
        }
      } catch (error: any) {
        if (gen !== pollGeneration) return
        errorMessage.value = extractFaanJyutError(error, '獲取導出狀態失敗')
        if ([401, 403, 404].includes(error.statusCode ?? error.response?.status)) {
          pendingExportId.value = null
          stopPolling()
          return
        }
      } finally {
        if (pollController === request) pollController = null
      }
      scheduleNextPoll(gen)
    }, POLL_INTERVAL_MS)
  }

  function startPolling(): void {
    if (polling.value) return
    polling.value = true
    const gen = ++pollGeneration
    scheduleNextPoll(gen)
  }

  function stopPolling(): void {
    polling.value = false
    ++pollGeneration
    pollController?.abort()
    pollController = null
    if (pollTimer) {
      clearTimeout(pollTimer)
      pollTimer = null
    }
  }

  onBeforeUnmount(() => {
    stopPolling()
    controller?.abort()
    controller = null
  })

  return {
    batches,
    total,
    page,
    perPage,
    totalPages,
    loading,
    errorMessage,
    pendingExportId,
    trackedBatch,
    polling,
    createExport,
    fetchBatches,
    startPolling,
    stopPolling,
  }
}
