import type { MaybeRefOrGetter } from 'vue'
import type { AgentPageContext } from '../types/agent'

export function useAgentPageContext() {
  const pageContext = useState<AgentPageContext | null>('agent-page-context', () => null)

  function setPageContext(context: AgentPageContext | null) {
    pageContext.value = context
  }

  function clearPageContext() {
    pageContext.value = null
  }

  function bindPageContext(source: MaybeRefOrGetter<AgentPageContext>) {
    const active = ref(true)
    let lastContext: AgentPageContext | null = null
    watchEffect(() => {
      if (active.value) {
        lastContext = toValue(source)
        pageContext.value = lastContext
      }
    })
    onActivated(() => { active.value = true })
    onDeactivated(() => {
      active.value = false
      if (pageContext.value && toRaw(pageContext.value) === toRaw(lastContext)) pageContext.value = null
    })
    onScopeDispose(() => {
      if (pageContext.value && toRaw(pageContext.value) === toRaw(lastContext)) pageContext.value = null
    })
  }

  return {
    pageContext,
    setPageContext,
    clearPageContext,
    bindPageContext
  }
}
