import type { FaanJyutImportBatchDetail } from '~/types/faanjyut'
import { extractFaanJyutError } from '~/utils/faanjyutFormat'

/**
 * 泛粵導入批次詳情（GET /api/faanjyut/import-batches/:id）。
 * 附帶空 ID 攔截、請求序號與 AbortController 競態防護。
 */
export function useFaanjyutImportBatchDetail() {
  const data = ref<FaanJyutImportBatchDetail | null>(null)
  const loading = ref(false)
  const errorMessage = ref<string | null>(null)

  let requestSeq = 0
  let controller: AbortController | null = null

  async function fetchBatch(batchId: string): Promise<FaanJyutImportBatchDetail | null> {
    const trimmed = batchId?.trim()
    controller?.abort()
    controller = null
    const seq = ++requestSeq
    if (!trimmed) {
      data.value = null
      errorMessage.value = '缺少批次 ID'
      loading.value = false
      return null
    }
    const localController =
      typeof AbortController !== 'undefined' ? new AbortController() : null
    controller = localController
    loading.value = true
    errorMessage.value = null
    try {
      const response = await $fetch<{ success: boolean; data: FaanJyutImportBatchDetail }>(
        `/api/faanjyut/import-batches/${encodeURIComponent(trimmed)}`,
        {
          ...(localController ? { signal: localController.signal } : {}),
        },
      )
      if (seq !== requestSeq) return null
      data.value = response.data
      return response.data
    } catch (error: any) {
      const aborted =
        error?.name === 'AbortError' || localController?.signal.aborted
      if (aborted || seq !== requestSeq) return null
      data.value = null
      errorMessage.value = extractFaanJyutError(error, '獲取導入批次詳情失敗')
      return null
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

  return { data, loading, errorMessage, fetchBatch }
}
