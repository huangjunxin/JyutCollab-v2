import { onMounted, onUnmounted } from 'vue'

/** Mobile breakpoint threshold in pixels (matches Tailwind `md` breakpoint). */
export const MOBILE_BREAKPOINT = 768

const MOBILE_UA_PATTERN = /Android|webOS|iPhone|iPod|BlackBerry|IEMobile|Opera Mini/i

function detectInitialMobile(): boolean {
  if (import.meta.server) {
    const headers = useRequestHeaders(['sec-ch-ua-mobile', 'user-agent'])
    if (headers['sec-ch-ua-mobile'] === '?1') return true
    if (headers['sec-ch-ua-mobile'] === '?0') return false
    const ua = headers['user-agent'] || ''
    return MOBILE_UA_PATTERN.test(ua)
  }
  return window.matchMedia(`(max-width: ${MOBILE_BREAKPOINT - 1}px)`).matches
}

/**
 * Reactive mobile detection using SSR request headers + `window.matchMedia`.
 * Preserves desktop-first default when no mobile UA is present and avoids FODU on mobile devices.
 */
export function useMobileBreakpoint() {
  const isMobile = useState<boolean>('mobile-breakpoint', detectInitialMobile)

  let mql: MediaQueryList | null = null

  function onChange(e: MediaQueryListEvent) {
    isMobile.value = e.matches
  }

  onMounted(() => {
    mql = window.matchMedia(`(max-width: ${MOBILE_BREAKPOINT - 1}px)`)
    isMobile.value = mql.matches
    mql.addEventListener('change', onChange)
  })

  onUnmounted(() => {
    mql?.removeEventListener('change', onChange)
    mql = null
  })

  return { isMobile }
}
