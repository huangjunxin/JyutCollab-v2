import type { FaanJyutImportBatchSummary } from '~/types/faanjyut'
import type { PaginatedResponse } from '~/types'
import { extractFaanJyutError } from '~/utils/faanjyutFormat'

/**
 * 泛粵導入批次列表（GET /api/faanjyut/import-batches）。
 * 僅在請求成功時同步 page，失敗保持原頁並顯示錯誤。
 */
export function useFaanjyutImportBatches() {
  const batches = ref<FaanJyutImportBatchSummary[]>([])
  const total = ref(0)
  const page = ref(1)
  const perPage = ref(20)
  const totalPages = ref(1)
  const loading = ref(false)
  const errorMessage = ref<string | null>(null)

  let requestSeq = 0
  let controller: AbortController | null = null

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
      const response = await $fetch<PaginatedResponse<FaanJyutImportBatchSummary>>(
        `/api/faanjyut/import-batches?${params.toString()}`,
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
        errorMessage.value = extractFaanJyutError(error, '獲取導入批次列表失敗')
      }
      return false
    } finally {
      if (seq === requestSeq) {
        loading.value = false
        if (controller === localController) controller = null
      }
    }
  }

  onBeforeUnmount(() => {
    controller?.abort()
    controller = null
  })

  return { batches, total, page, perPage, totalPages, loading, errorMessage, fetchBatches }
}
