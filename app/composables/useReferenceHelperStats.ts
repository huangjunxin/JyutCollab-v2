import { useCachedAsyncData, CACHE_TTL } from './useDataCache'
export type { ReferenceHelperTypeStats, ReferenceHelperStats } from '~shared/reference-helpers'
import type { ReferenceHelperStats } from '~shared/reference-helpers'

export const useReferenceHelperStats = () => {
  const { user, canReview } = useAuth()

  const statsKey = computed(() => `stats:reference-helpers:${user.value?.id || 'anon'}`)

  const statsAsync = useCachedAsyncData<ReferenceHelperStats | null>(
    statsKey,
    () => $fetch<ReferenceHelperStats>('/api/stats/reference-helpers', { query: { scope: 'filling' } }),
    {
      ttl: CACHE_TTL.stats,
      lazy: true,
      immediate: false,
      default: () => null
    }
  )

  const loading = computed(() =>
    canReview.value && (statsAsync.pending.value || statsAsync.status.value === 'idle')
  )
  const error = computed(() => statsAsync.error.value?.message || null)

  async function runFetch(cause?: 'initial') {
    if (!canReview.value) {
      statsAsync.data.value = null
      return
    }

    await statsAsync.execute(cause ? { cause } : undefined)
  }

  async function fetchStats() {
    await runFetch('initial')
  }

  async function refresh() {
    await runFetch()
  }

  return {
    stats: statsAsync.data,
    loading,
    error,
    fetchStats,
    refresh
  }
}
