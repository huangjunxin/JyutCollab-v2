import { useCachedAsyncData, CACHE_TTL } from './useDataCache'

export interface DialectStat {
  dialect: string
  count: number
  approved: number
}

export interface TypeStat {
  type: string
  count: number
}

export interface DailyActivity {
  date: string
  created: number
  approved: number
  updated: number
}

export interface EnhancedUserStats {
  total: number
  pending: number
  approved: number
  rejected: number
  byDialect: DialectStat[]
  byType: TypeStat[]
  recentActivity: {
    entriesCreated: number
    entriesApproved: number
    entriesUpdated: number
  }
  streak: {
    current: number
    longest: number
  }
  approvalRate: number
  avgReviewTime: number
  dailyActivity: DailyActivity[]
}

export interface UrgencyBucket {
  range: string
  count: number
}

export interface DialectPending {
  dialect: string
  pending: number
  total: number
}

export interface EnhancedReviewerStats {
  pending: number
  reviewedByMe: number
  urgencyBuckets: UrgencyBucket[]
  byDialect: DialectPending[]
  myPerformance: {
    avgReviewTime: number
    approvalRate: number
    todayReviewed: number
    thisWeekReviewed: number
  }
}

export const useEnhancedStats = () => {
  const { user, isAuthenticated, canReview } = useAuth()

  const userStatsKey = computed(() => `stats:user:enhanced:${user.value?.id || 'anon'}`)
  const reviewerStatsKey = computed(() => `stats:reviewer:enhanced:${user.value?.id || 'anon'}`)

  const userStatsAsync = useCachedAsyncData<EnhancedUserStats | null>(
    userStatsKey,
    () => $fetch<EnhancedUserStats>('/api/stats/mine/enhanced'),
    {
      ttl: CACHE_TTL.stats,
      lazy: true,
      immediate: false,
      default: () => null
    }
  )

  const reviewerStatsAsync = useCachedAsyncData<EnhancedReviewerStats | null>(
    reviewerStatsKey,
    () => $fetch<EnhancedReviewerStats>('/api/stats/reviewer/enhanced'),
    {
      ttl: CACHE_TTL.stats,
      lazy: true,
      immediate: false,
      default: () => null
    }
  )

  const loading = computed(() =>
    isAuthenticated.value && (
      userStatsAsync.pending.value ||
      userStatsAsync.status.value === 'idle' ||
      (canReview.value && (reviewerStatsAsync.pending.value || reviewerStatsAsync.status.value === 'idle'))
    )
  )

  const userError = computed(() => userStatsAsync.error.value?.message || null)
  const reviewerError = computed(() => reviewerStatsAsync.error.value?.message || null)
  const error = computed(() => userError.value || reviewerError.value || null)

  async function runFetch(cause?: 'initial') {
    if (!isAuthenticated.value) {
      userStatsAsync.data.value = null
      reviewerStatsAsync.data.value = null
      return
    }

    const opts = cause ? { cause } : undefined
    await Promise.all([
      userStatsAsync.execute(opts),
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
    userStats: userStatsAsync.data,
    reviewerStats: reviewerStatsAsync.data,
    loading,
    userError,
    reviewerError,
    error,
    fetchStats,
    refresh
  }
}
