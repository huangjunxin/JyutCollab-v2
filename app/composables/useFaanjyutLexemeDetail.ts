import type { FaanJyutLexemeDetail } from '~/types/faanjyut'
import { extractFaanJyutError } from '~/utils/faanjyutFormat'

/**
 * 泛粵詞條詳情（GET /api/faanjyut/lexemes/:id）。
 * 響應信封 { success, data, writeEnabled }；附帶請求序號與 AbortController 競態防護。
 */
export function useFaanjyutLexemeDetail() {
  const data = ref<FaanJyutLexemeDetail | null>(null)
  const loading = ref(false)
  const errorMessage = ref<string | null>(null)
  type Items = import('~shared/faanjyut-access').SheetAccess['items']
  const access = ref<Items>()
  const writeEnabled = ref(false)

  let requestSeq = 0
  let controller: AbortController | null = null

  async function fetchLexeme(id: string): Promise<FaanJyutLexemeDetail | null> {
    const trimmed = id?.trim()
    controller?.abort()
    controller = null
    const seq = ++requestSeq
    if (!trimmed) {
      data.value = null
      writeEnabled.value = false
      errorMessage.value = '缺少詞條 ID'
      loading.value = false
      return null
    }
    const localController =
      typeof AbortController !== 'undefined' ? new AbortController() : null
    controller = localController
    loading.value = true
    errorMessage.value = null
    try {
      const response = await $fetch<{
        success: boolean
        data: FaanJyutLexemeDetail
        access: Items
        writeEnabled: boolean
      }>(`/api/faanjyut/lexemes/${encodeURIComponent(trimmed)}`, {
        ...(localController ? { signal: localController.signal } : {}),
      })
      if (seq !== requestSeq) return null
      data.value = response.data
      access.value = response.access
      writeEnabled.value = response.writeEnabled === true
      return response.data
    } catch (error: any) {
      const aborted =
        error?.name === 'AbortError' || localController?.signal.aborted
      if (aborted || seq !== requestSeq) return null
      data.value = null
      writeEnabled.value = false
      errorMessage.value = extractFaanJyutError(error, '獲取詞條詳情失敗')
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

  return { data, loading, errorMessage, writeEnabled, access, fetchLexeme }
}
