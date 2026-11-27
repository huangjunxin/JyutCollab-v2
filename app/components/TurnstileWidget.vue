<template>
  <div v-if="siteKey" ref="containerRef" class="cf-turnstile-wrapper min-h-[65px] flex justify-center"></div>
</template>

<script lang="ts">
const TURNSTILE_SCRIPT_SRC = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit&onload=__turnstileOnLoad'
const LOAD_TIMEOUT_MS = 15_000

let scriptPromise: Promise<void> | null = null

function loadTurnstileScript(): Promise<void> {
  if (typeof window === 'undefined') return Promise.resolve()
  if ((window as any).turnstile) return Promise.resolve()
  if (scriptPromise) return scriptPromise

  scriptPromise = new Promise<void>((resolve, reject) => {
    let settled = false
    const cleanup = () => {
      clearTimeout(timeoutId)
      delete (window as any).__turnstileOnLoad
    }
    const fail = (err: Error) => {
      if (settled) return
      settled = true
      cleanup()
      scriptPromise = null
      reject(err)
    }
    const succeed = () => {
      if (settled) return
      settled = true
      cleanup()
      resolve()
    }

    const timeoutId = setTimeout(() => {
      fail(new Error('Turnstile script load timeout'))
    }, LOAD_TIMEOUT_MS)

    ;(window as any).__turnstileOnLoad = succeed

    const existing = document.querySelector<HTMLScriptElement>('script[src*="challenges.cloudflare.com/turnstile"]')
    if (existing) {
      existing.addEventListener('error', () => fail(new Error('Turnstile script load failed')), { once: true })
      const poll = setInterval(() => {
        if (settled) {
          clearInterval(poll)
          return
        }
        if ((window as any).turnstile) {
          clearInterval(poll)
          succeed()
        }
      }, 50)
      return
    }

    const script = document.createElement('script')
    script.src = TURNSTILE_SCRIPT_SRC
    script.async = true
    script.defer = true
    script.onerror = () => {
      script.remove()
      fail(new Error('Turnstile script load failed'))
    }
    document.head.appendChild(script)
  })

  return scriptPromise
}
</script>

<script setup lang="ts">
/**
 * Cloudflare Turnstile widget — managed mode.
 *
 * Usage: <TurnstileWidget @token="onToken" ref="turnstileRef" />
 * The widget auto-renders on mount. Call turnstileRef.reset() to reset.
 */

const emit = defineEmits<{
  token: [token: string]
  error: []
}>()

const containerRef = ref<HTMLElement>()
let widgetId: string | null = null
let isDisposed = false

const config = useRuntimeConfig()
const siteKey = config.public.turnstileSiteKey

function render() {
  if (isDisposed || !containerRef.value || !siteKey) return
  const turnstile = (window as any).turnstile
  if (!turnstile) return

  widgetId = turnstile.render(containerRef.value, {
    sitekey: siteKey,
    theme: 'auto',
    size: 'normal',
    callback: (token: string) => {
      emit('token', token)
    },
    'error-callback': () => {
      emit('error')
    },
    'expired-callback': () => {
      emit('error')
    }
  })
}

function reset() {
  const turnstile = (window as any).turnstile
  if (turnstile && widgetId) {
    turnstile.reset(widgetId)
  }
}

defineExpose({ reset })

onMounted(async () => {
  if (!siteKey) return
  try {
    await loadTurnstileScript()
    await nextTick()
    render()
  } catch {
    if (!isDisposed) {
      emit('error')
    }
  }
})

onUnmounted(() => {
  isDisposed = true
  const turnstile = (window as any).turnstile
  if (turnstile && widgetId) {
    try { turnstile.remove(widgetId) } catch (_) {}
  }
  widgetId = null
})
</script>
