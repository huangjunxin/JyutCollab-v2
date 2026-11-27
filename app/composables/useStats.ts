import type { SiteStats, UserStats, ReviewerStats } from '~/types'
import { useCachedAsyncData, CACHE_TTL } from './useDataCache'

export const useStats = () => {
  const { user, isAuthenticated, canReview } = useAuth()

  const userStatsKey = computed(() => `stats:user:${user.value?.id || 'anon'}`)
  const reviewerStatsKey = computed(() => `stats:reviewer:${user.value?.id || 'anon'}`)

  const siteStatsAsync = useCachedAsyncData<SiteStats>(
    'stats:site',
    () => $fetch<SiteStats>('/api/stats'),
    {
      ttl: CACHE_TTL.stats,
      lazy: true,
      immediate: false,
      default: () => ({ total: 0, approved: 0, pending: 0, rejected: 0, contributors: 0, activeContributors: 0, recentContributions: 0 })
    }
  )

  const userStatsAsync = useCachedAsyncData<UserStats | null>(
    userStatsKey,
    () => $fetch<UserStats>('/api/stats/mine'),
    {
      ttl: CACHE_TTL.stats,
      lazy: true,
      immediate: false,
      default: () => null
    }
  )

  const reviewerStatsAsync = useCachedAsyncData<ReviewerStats | null>(
    reviewerStatsKey,
    () => $fetch<ReviewerStats>('/api/stats/reviewer'),
    {
      ttl: CACHE_TTL.stats,
      lazy: true,
      immediate: false,
      default: () => null
    }
  )

  const loading = computed(() =>
    siteStatsAsync.pending.value ||
    siteStatsAsync.status.value === 'idle' ||
    (isAuthenticated.value && (userStatsAsync.pending.value || userStatsAsync.status.value === 'idle')) ||
    (canReview.value && (reviewerStatsAsync.pending.value || reviewerStatsAsync.status.value === 'idle'))
  )

  const siteError = computed(() => siteStatsAsync.error.value?.message || null)
  const userError = computed(() => userStatsAsync.error.value?.message || null)
  const reviewerError = computed(() => reviewerStatsAsync.error.value?.message || null)
  const error = computed(() => siteError.value || userError.value || reviewerError.value || null)

  async function runFetch(cause?: 'initial') {
    const opts = cause ? { cause } : undefined
    await Promise.all([
      siteStatsAsync.execute(opts),
      isAuthenticated.value ? userStatsAsync.execute(opts) : Promise.resolve(),
      canReview.value ? reviewerStatsAsync.execute(opts) : Promise.resolve()
    ])
  }

  async function fetchStats() {
    await runFetch('initial')
  }

  async function refresh() {
    await runFetch()
  }

  return {
    siteStats: siteStatsAsync.data,
    userStats: userStatsAsync.data,
    reviewerStats: reviewerStatsAsync.data,
    loading,
    siteError,
    userError,
    reviewerError,
    error,
    fetchStats,
    refresh
  }
}
