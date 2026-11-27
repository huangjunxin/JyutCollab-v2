import type { AsyncData, AsyncDataOptions, NuxtError } from '#app'
import type { KeysOf } from '#app/composables/asyncData'
import type { MaybeRefOrGetter, Ref } from 'vue'

export const CACHE_TTL = {
  stats: 5 * 60 * 1000,
  entries: 2 * 60 * 1000,
  review: 1 * 60 * 1000,
  histories: 2 * 60 * 1000,
  dialects: 30 * 60 * 1000
} as const

export function useCachedAsyncData<T>(
  key: MaybeRefOrGetter<string>,
  fetcher: () => Promise<T>,
  options: Omit<AsyncDataOptions<T, T, KeysOf<T>, T>, 'getCachedData'> & { ttl?: number; default: () => T | Ref<T> }
): AsyncData<T, NuxtError | undefined>
export function useCachedAsyncData<T>(
  key: MaybeRefOrGetter<string>,
  fetcher: () => Promise<T>,
  options?: Omit<AsyncDataOptions<T, T, KeysOf<T>, undefined>, 'getCachedData'> & { ttl?: number }
): AsyncData<T | undefined, NuxtError | undefined>
export function useCachedAsyncData<T, DefaultT = undefined>(
  key: MaybeRefOrGetter<string>,
  fetcher: () => Promise<T>,
  options: Omit<AsyncDataOptions<T, T, KeysOf<T>, DefaultT>, 'getCachedData'> & { ttl?: number } = {}
): AsyncData<T | DefaultT, NuxtError | undefined> {
  const ttl = options.ttl ?? CACHE_TTL.stats
  const nuxtApp = useNuxtApp()
  const resolvedKey = computed(() => toValue(key))
  const tsKey = computed(() => `_ts_${resolvedKey.value}`)

  const result = useAsyncData<T, NuxtError, T, KeysOf<T>, DefaultT>(resolvedKey, fetcher, {
    ...(options as AsyncDataOptions<T, T, KeysOf<T>, DefaultT>),
    getCachedData: (cachedKey, currentNuxtApp, ctx) => {
      if (ctx.cause === 'refresh:manual' || ctx.cause === 'refresh:hook') {
        return undefined
      }

      const timestamp = currentNuxtApp.payload.data[`_ts_${cachedKey}`] as number | undefined
      const cached = currentNuxtApp.payload.data[cachedKey]

      if (cached !== undefined && timestamp && Date.now() - timestamp < ttl) {
        return cached as T
      }
      return undefined
    }
  })

  watch([result.data, result.status], ([newData, status]) => {
    if (newData !== undefined && status === 'success') {
      nuxtApp.payload.data[tsKey.value] = Date.now()
    }
  }, { immediate: true })

  return result as unknown as AsyncData<T | DefaultT, NuxtError | undefined>
}

export function clearCacheByKey(keyPattern: string) {
  const nuxtApp = useNuxtApp()

  clearNuxtData(key => key.includes(keyPattern))
  Object.keys(nuxtApp.payload.data).forEach(key => {
    if (key.includes(keyPattern) || key === `_ts_${keyPattern}`) {
      delete nuxtApp.payload.data[key]
    }
  })
}

export function clearAllCache() {
  const nuxtApp = useNuxtApp()
  const isStaticDocKey = (key: string) => key.startsWith('docs-') || key.startsWith('_ts_docs-')

  clearNuxtData(key => !isStaticDocKey(key))
  Object.keys(nuxtApp.payload.data).forEach(key => {
    if (!isStaticDocKey(key)) {
      delete nuxtApp.payload.data[key]
    }
  })
}
