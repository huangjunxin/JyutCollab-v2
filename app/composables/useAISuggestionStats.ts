import { useCachedAsyncData, CACHE_TTL } from './useDataCache'

export interface AISuggestionTypeStats {
  type: 'definition' | 'theme_classification' | 'example' | 'register'
  label: string
  total: number
  pending: number
  accepted: number
  rejected: number
  modified: number
  ignored: number
  acceptanceRate: number
  modificationRate: number
  rejectionRate: number
  ignoredRate: number
}

export interface AISuggestionStats {
  total: number
  reviewedTotal: number
  pending: number
  accepted: number
  rejected: number
  modified: number
  ignored: number
  acceptanceRate: number
  modificationRate: number
  rejectionRate: number
  engagementRate: number
  ignoredRate: number
  byType: AISuggestionTypeStats[]
}

export const useAISuggestionStats = () => {
  const { user, canReview } = useAuth()

  const statsKey = computed(() => `stats:ai-suggestions:${user.value?.id || 'anon'}`)

  const statsAsync = useCachedAsyncData<AISuggestionStats | null>(
    statsKey,
    () => $fetch<AISuggestionStats>('/api/stats/ai-suggestions'),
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
