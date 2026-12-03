export function useEntriesCreateNavigation(create: () => void | Promise<void>, ready: Ref<boolean>) {
  const route = useRoute()
  const router = useRouter()
  let consuming = false

  async function consumeCreateRequest() {
    if (consuming || !ready.value || route.query.create !== '1') return
    consuming = true
    const query = { ...route.query }
    delete query.create
    try {
      await router.replace({ query })
      await nextTick()
      await create()
    } finally {
      consuming = false
    }
  }

  watch(() => route.query.create, consumeCreateRequest)
  watch(ready, consumeCreateRequest)
  onActivated(consumeCreateRequest)
}
