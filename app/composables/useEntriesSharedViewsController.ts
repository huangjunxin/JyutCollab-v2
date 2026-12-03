import type { Ref } from 'vue'
import type { SavedViewRecord } from '~/composables/useEntriesSavedViews'
import { decodeEntriesSharedView, ENTRIES_SHARED_VIEW_QUERY_PARAM, type EntriesSharedViewState } from '~/utils/entriesSharedView'

interface SharedViewsControllerOptions {
  selectedViewId: Ref<string | null>
  getViewById: (id: string) => Promise<SavedViewRecord>
  restoreSharedViewState: (state: EntriesSharedViewState) => void
}

type SharedViewBannerState =
  | { kind: 'named'; viewName: string; creatorName: string; state: EntriesSharedViewState }
  | { kind: 'anonymous'; state: EntriesSharedViewState }
  | { kind: 'not-found'; state?: undefined }

export function useEntriesSharedViewsController({ selectedViewId, getViewById, restoreSharedViewState }: SharedViewsControllerOptions) {
  const route = useRoute()
  let lastAppliedSharedView: string | null = null
  let sharedViewRequest = 0

  const sharedViewBanner = ref<SharedViewBannerState | null>(null)
  const sharedViewErrorReason = ref('')

  const mobileSharedViewBanner = computed(() => {
    if (!sharedViewBanner.value) return null
    if (sharedViewBanner.value.kind === 'named') {
      return {
        kind: 'named' as const,
        viewName: sharedViewBanner.value.viewName,
        creatorName: sharedViewBanner.value.creatorName
      }
    }
    if (sharedViewBanner.value.kind === 'anonymous') {
      return { kind: 'anonymous' as const }
    }
    return { kind: 'not-found' as const, reason: sharedViewErrorReason.value }
  })

  async function applySharedViewQuery(): Promise<boolean> {
    const request = ++sharedViewRequest
    const sharedViewParam = route.query[ENTRIES_SHARED_VIEW_QUERY_PARAM]
    if (typeof sharedViewParam !== 'string') {
      sharedViewErrorReason.value = ''
      sharedViewBanner.value = null
      lastAppliedSharedView = null
      return false
    }
    if (lastAppliedSharedView === sharedViewParam) return false

    if (sharedViewParam.startsWith('eyJ')) {
      const result = decodeEntriesSharedView(sharedViewParam)
      if (!result.ok) {
        sharedViewErrorReason.value = result.reason || '分享連結格式無效或已損壞'
        sharedViewBanner.value = { kind: 'not-found' }
        lastAppliedSharedView = sharedViewParam
        return false
      }
      sharedViewErrorReason.value = ''
      restoreSharedViewState(result.data)
      sharedViewBanner.value = { kind: 'anonymous', state: result.data }
      selectedViewId.value = null
      lastAppliedSharedView = sharedViewParam
      return true
    }

    const isCurrentRequest = () => request === sharedViewRequest && sharedViewParam === route.query[ENTRIES_SHARED_VIEW_QUERY_PARAM]
    try {
      const view = await getViewById(sharedViewParam)
      if (!isCurrentRequest()) return false
      sharedViewErrorReason.value = ''
      restoreSharedViewState(view.state)
      selectedViewId.value = view.id
      sharedViewBanner.value = {
        kind: 'named',
        viewName: view.name,
        creatorName: view.creatorName || '未知用戶',
        state: view.state
      }
      lastAppliedSharedView = sharedViewParam
      return true
    } catch {
      if (!isCurrentRequest()) return false
      sharedViewErrorReason.value = '視圖可能已被刪除或設為私人'
      sharedViewBanner.value = { kind: 'not-found' }
      lastAppliedSharedView = sharedViewParam
      return false
    }
  }

  function clearSharedViewQuery() {
    sharedViewRequest++
    const query = { ...route.query }
    delete query[ENTRIES_SHARED_VIEW_QUERY_PARAM]
    sharedViewErrorReason.value = ''
    sharedViewBanner.value = null
    lastAppliedSharedView = null
    navigateTo({ path: route.path, query }, { replace: true })
  }

  return { sharedViewBanner, sharedViewErrorReason, mobileSharedViewBanner, applySharedViewQuery, clearSharedViewQuery }
}
