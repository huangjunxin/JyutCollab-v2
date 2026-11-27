import type { MaybeRefOrGetter } from 'vue'
import type { AgentPageContext } from '../types/agent'

/**
 * Shared page context state for the AI Agent panel.
 * Replaces provide/inject (which fails because <AgentPanel> is a sibling of <slot /> in default.vue).
 */
export function useAgentPageContext() {
  const pageContext = useState<AgentPageContext | null>('agent-page-context', () => null)

  function setPageContext(context: AgentPageContext | null) {
    pageContext.value = context
  }

  function clearPageContext() {
    pageContext.value = null
  }

  function bindPageContext(source: MaybeRefOrGetter<AgentPageContext>) {
    watchEffect(() => {
      pageContext.value = toValue(source)
    })
    onScopeDispose(() => {
      pageContext.value = null
    })
  }

  return {
    pageContext,
    setPageContext,
    clearPageContext,
    bindPageContext
  }
}
