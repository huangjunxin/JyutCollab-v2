import type { EditHistory } from '~/types'
import { useCachedAsyncData, CACHE_TTL } from './useDataCache'

export const useRecentActivities = (limit: number = 5, scope: 'mine' | 'all' = 'mine') => {
  const { user, isAuthenticated } = useAuth()

  const cacheKey = computed(() => `activities:${scope}:${limit}:${user.value?.id || 'anon'}`)

  const result = useCachedAsyncData<EditHistory[]>(
    cacheKey,
    async () => {
      if (!isAuthenticated.value) {
        return []
      }

      const query: Record<string, any> = {
        perPage: limit,
        page: 1
      }

      if (scope === 'mine') {
        query.userId = 'me'
      }

      const response = await $fetch<{ data: EditHistory[] }>('/api/histories', { query })
      return response.data || []
    },
    {
      ttl: CACHE_TTL.histories,
      lazy: true,
      immediate: false,
      default: () => [],
      watch: [isAuthenticated]
    }
  )

  const activities = computed(() => result.data.value ?? [])
  const loading = computed(() => isAuthenticated.value && (result.pending.value || result.status.value === 'idle'))
  const error = computed(() => result.error.value?.message || null)

  async function fetchActivities() {
    await result.execute({ cause: 'initial' })
  }

  async function refresh() {
    await result.execute()
  }

  return {
    activities,
    loading,
    error,
    fetchActivities,
    refresh
  }
}
